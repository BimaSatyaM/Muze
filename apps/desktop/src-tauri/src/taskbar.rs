use tauri::{AppHandle, WebviewWindow};

#[cfg(windows)]
mod imp {
    use super::*;
    use std::cell::RefCell;
    use std::ffi::c_void;
    use windows::core::{w, BOOL};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        CreateBitmap, CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
    use windows::Win32::UI::Shell::{
        DefSubclassProc, ITaskbarList3, SetWindowSubclass, TaskbarList, THBF_ENABLED,
        THBN_CLICKED, THB_FLAGS, THB_ICON, THB_TOOLTIP, THUMBBUTTON,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateIconIndirect, DestroyIcon, RegisterWindowMessageW, HICON, ICONINFO, WM_COMMAND,
    };

    const SUBCLASS_ID: usize = 0x4D55_5A45;
    const BTN_PREV: u32 = 1001;
    const BTN_PLAY_PAUSE: u32 = 1002;
    const BTN_NEXT: u32 = 1003;
    const ICON_SIZE: usize = 32;

    enum GlyphKind {
        Prev,
        Play,
        Pause,
        Next,
    }

    struct TaskbarController {
        hwnd: HWND,
        app: AppHandle,
        taskbar: ITaskbarList3,
        created_msg: u32,
        buttons_added: bool,
        is_playing: bool,
        icon_prev: HICON,
        icon_play: HICON,
        icon_pause: HICON,
        icon_next: HICON,
    }

    impl Drop for TaskbarController {
        fn drop(&mut self) {
            unsafe {
                let _ = DestroyIcon(self.icon_prev);
                let _ = DestroyIcon(self.icon_play);
                let _ = DestroyIcon(self.icon_pause);
                let _ = DestroyIcon(self.icon_next);
            }
        }
    }

    thread_local! {
        static TASKBAR: RefCell<Option<TaskbarController>> = const { RefCell::new(None) };
    }

    fn glyph_contains(kind: &GlyphKind, x: f32, y: f32) -> bool {
        match kind {
            GlyphKind::Prev => {
                let bar = (7.5..=10.5).contains(&x) && (7.5..=24.5).contains(&y);
                let tri = (11.5..=24.5).contains(&x)
                    && (y - 16.0).abs() <= ((x - 11.5) / 13.0) * 8.5;
                bar || tri
            }
            GlyphKind::Next => {
                let tri = (7.5..=20.5).contains(&x)
                    && (y - 16.0).abs() <= ((20.5 - x) / 13.0) * 8.5;
                let bar = (21.5..=24.5).contains(&x) && (7.5..=24.5).contains(&y);
                tri || bar
            }
            GlyphKind::Play => {
                (10.0..=24.5).contains(&x) && (y - 16.0).abs() <= ((24.5 - x) / 14.5) * 9.5
            }
            GlyphKind::Pause => {
                let left = (9.0..=13.5).contains(&x) && (7.0..=25.0).contains(&y);
                let right = (18.5..=23.0).contains(&x) && (7.0..=25.0).contains(&y);
                left || right
            }
        }
    }

    fn render_glyph_bgra(kind: GlyphKind) -> Vec<u8> {
        let mut pixels = vec![0u8; ICON_SIZE * ICON_SIZE * 4];
        for py in 0..ICON_SIZE {
            for px in 0..ICON_SIZE {
                let mut hits = 0u32;
                for sy in 0..4 {
                    for sx in 0..4 {
                        let fx = px as f32 + (sx as f32 + 0.5) * 0.25;
                        let fy = py as f32 + (sy as f32 + 0.5) * 0.25;
                        if glyph_contains(&kind, fx, fy) {
                            hits += 1;
                        }
                    }
                }
                if hits > 0 {
                    let alpha = ((hits * 255 + 8) / 16).min(255) as u8;
                    let idx = (py * ICON_SIZE + px) * 4;
                    pixels[idx] = alpha;
                    pixels[idx + 1] = alpha;
                    pixels[idx + 2] = alpha;
                    pixels[idx + 3] = alpha;
                }
            }
        }
        pixels
    }

    unsafe fn create_glyph_icon(kind: GlyphKind) -> Option<HICON> {
        let pixels = render_glyph_bgra(kind);
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: ICON_SIZE as i32,
                biHeight: -(ICON_SIZE as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bits: *mut c_void = std::ptr::null_mut();
        let hbm_color = CreateDIBSection(None, &bmi, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        if bits.is_null() {
            let _ = DeleteObject(hbm_color.into());
            return None;
        }
        std::ptr::copy_nonoverlapping(pixels.as_ptr(), bits as *mut u8, pixels.len());

        let hbm_mask = CreateBitmap(ICON_SIZE as i32, ICON_SIZE as i32, 1, 1, None);
        if hbm_mask.is_invalid() {
            let _ = DeleteObject(hbm_color.into());
            return None;
        }

        let icon_info = ICONINFO {
            fIcon: BOOL(1),
            xHotspot: 0,
            yHotspot: 0,
            hbmMask: hbm_mask,
            hbmColor: hbm_color,
        };
        let icon = CreateIconIndirect(&icon_info).ok();
        let _ = DeleteObject(hbm_color.into());
        let _ = DeleteObject(hbm_mask.into());
        icon
    }

    fn encode_tooltip(text: &str) -> [u16; 260] {
        let mut tip = [0u16; 260];
        for (slot, unit) in tip.iter_mut().take(259).zip(text.encode_utf16()) {
            *slot = unit;
        }
        tip
    }

    fn make_buttons(ctrl: &TaskbarController) -> [THUMBBUTTON; 3] {
        let mask = THB_ICON | THB_TOOLTIP | THB_FLAGS;
        let (play_icon, play_tip) = if ctrl.is_playing {
            (ctrl.icon_pause, "Pause")
        } else {
            (ctrl.icon_play, "Play")
        };

        [
            THUMBBUTTON {
                dwMask: mask,
                iId: BTN_PREV,
                iBitmap: 0,
                hIcon: ctrl.icon_prev,
                szTip: encode_tooltip("Previous"),
                dwFlags: THBF_ENABLED,
            },
            THUMBBUTTON {
                dwMask: mask,
                iId: BTN_PLAY_PAUSE,
                iBitmap: 0,
                hIcon: play_icon,
                szTip: encode_tooltip(play_tip),
                dwFlags: THBF_ENABLED,
            },
            THUMBBUTTON {
                dwMask: mask,
                iId: BTN_NEXT,
                iBitmap: 0,
                hIcon: ctrl.icon_next,
                szTip: encode_tooltip("Next"),
                dwFlags: THBF_ENABLED,
            },
        ]
    }

    fn sync_buttons(ctrl: &mut TaskbarController, force_add: bool) {
        let buttons = make_buttons(ctrl);
        unsafe {
            if force_add || !ctrl.buttons_added {
                if ctrl.taskbar.ThumbBarAddButtons(ctrl.hwnd, &buttons).is_ok() {
                    ctrl.buttons_added = true;
                    return;
                }
            }
            if ctrl.taskbar.ThumbBarUpdateButtons(ctrl.hwnd, &buttons).is_ok() {
                ctrl.buttons_added = true;
            }
        }
    }

    unsafe extern "system" fn taskbar_subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _uid: usize,
        _ref_data: usize,
    ) -> LRESULT {
        let mut handled_action: Option<(AppHandle, &'static str)> = None;

        TASKBAR.with(|slot| {
            let mut guard = slot.borrow_mut();
            let Some(ctrl) = guard.as_mut() else {
                return;
            };
            if msg == ctrl.created_msg && ctrl.created_msg != 0 {
                ctrl.buttons_added = false;
                sync_buttons(ctrl, true);
                return;
            }
            if msg == WM_COMMAND {
                let hi = ((wparam.0 >> 16) & 0xFFFF) as u32;
                let lo = (wparam.0 & 0xFFFF) as u32;
                if hi == THBN_CLICKED {
                    let action = match lo {
                        BTN_PREV => Some("prev"),
                        BTN_PLAY_PAUSE => Some("toggle"),
                        BTN_NEXT => Some("next"),
                        _ => None,
                    };
                    if let Some(act) = action {
                        handled_action = Some((ctrl.app.clone(), act));
                    }
                }
            }
        });

        if let Some((app, action)) = handled_action {
            crate::dispatch_player_action(&app, action);
            return LRESULT(0);
        }

        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    pub fn setup_taskbar_controls(window: &WebviewWindow, app: &AppHandle) {
        let Ok(raw_hwnd) = window.hwnd() else {
            return;
        };
        let hwnd = HWND(raw_hwnd.0);
        unsafe {
            let Ok(taskbar) =
                CoCreateInstance::<_, ITaskbarList3>(&TaskbarList, None, CLSCTX_INPROC_SERVER)
            else {
                return;
            };
            if taskbar.HrInit().is_err() {
                return;
            }
            let (Some(icon_prev), Some(icon_play), Some(icon_pause), Some(icon_next)) = (
                create_glyph_icon(GlyphKind::Prev),
                create_glyph_icon(GlyphKind::Play),
                create_glyph_icon(GlyphKind::Pause),
                create_glyph_icon(GlyphKind::Next),
            ) else {
                return;
            };

            let created_msg = RegisterWindowMessageW(w!("TaskbarButtonCreated"));
            let mut ctrl = TaskbarController {
                hwnd,
                app: app.clone(),
                taskbar,
                created_msg,
                buttons_added: false,
                is_playing: false,
                icon_prev,
                icon_play,
                icon_pause,
                icon_next,
            };
            sync_buttons(&mut ctrl, true);
            TASKBAR.with(|slot| {
                *slot.borrow_mut() = Some(ctrl);
            });
            let _ = SetWindowSubclass(hwnd, Some(taskbar_subclass_proc), SUBCLASS_ID, 0);
        }
    }

    pub fn update_playing_state(app: &AppHandle, playing: bool) {
        let _ = app.run_on_main_thread(move || {
            TASKBAR.with(|slot| {
                let mut guard = slot.borrow_mut();
                let Some(ctrl) = guard.as_mut() else {
                    return;
                };
                if ctrl.is_playing == playing && ctrl.buttons_added {
                    return;
                }
                ctrl.is_playing = playing;
                sync_buttons(ctrl, false);
            });
        });
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn taskbar_glyphs_render_non_empty_anti_aliased_icons() {
            for kind in [
                GlyphKind::Prev,
                GlyphKind::Play,
                GlyphKind::Pause,
                GlyphKind::Next,
            ] {
                let pixels = render_glyph_bgra(kind);
                assert_eq!(pixels.len(), ICON_SIZE * ICON_SIZE * 4);
                let opaque = pixels.chunks_exact(4).filter(|px| px[3] > 0).count();
                assert!(opaque > 40, "glyph rendered too few pixels: {opaque}");
            }
        }
    }
}

#[cfg(windows)]
pub use imp::{setup_taskbar_controls, update_playing_state};

#[cfg(not(windows))]
pub fn setup_taskbar_controls(_window: &WebviewWindow, _app: &AppHandle) {}

#[cfg(not(windows))]
pub fn update_playing_state(_app: &AppHandle, _playing: bool) {}
