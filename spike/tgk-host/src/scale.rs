//! Keeps the scale of the page correct when the cell size of the terminal changes.
//!
//! tgk finds the device pixel ratio one time, from the cell size at the start. This renderer
//! gives each viewport of tgk to Ladybird with the ratio of the terminal at that time.

use std::sync::{Arc, Mutex};

use tgk::term::controlling_window_size;
use tgk::{
    Activity, CellSize, Command, EventSink, InputEvent, Renderer, RendererError, RendererEvent,
    Viewport,
};

/// The cell size of the terminal now, in device pixels, if the terminal gives its size in pixels.
pub fn terminal_cell() -> Option<CellSize> {
    controlling_window_size().ok()?.cell_size()
}

/// The ratio after the height of a cell changed from `before` to `after`.
///
/// A window that moves to a display with a different scale gets cells of two times, or half, the
/// size. A font zoom has smaller steps, and must not change the scale of the page.
pub fn next_ratio(ratio: f32, before: u32, after: u32) -> f32 {
    let change = f64::from(after) / f64::from(before.max(1));
    if (1.8..=2.2).contains(&change) {
        2.0
    } else if (0.45..=0.55).contains(&change) {
        1.0
    } else {
        ratio
    }
}

/// Sends events to tgk as if the page sent them. It is empty until the renderer starts.
#[derive(Clone, Default)]
pub struct PageEvents(Arc<Mutex<Option<EventSink>>>);

impl PageEvents {
    pub fn send(&self, event: RendererEvent) {
        if let Some(sink) = &*self.0.lock().unwrap() {
            let _ = sink.send(event);
        }
    }
}

pub struct ScaledRenderer<R> {
    inner: R,
    events: PageEvents,
    /// The ratio that the user set. Then it does not change.
    fixed: bool,
    ratio: f32,
    cell: Option<CellSize>,
}

impl<R: Renderer> ScaledRenderer<R> {
    pub fn new(inner: R, events: PageEvents, fixed: bool) -> Self {
        Self { inner, events, fixed, ratio: 1.0, cell: None }
    }
}

impl<R: Renderer> Renderer for ScaledRenderer<R> {
    fn start(&mut self, viewport: Viewport, sink: EventSink) -> Result<(), RendererError> {
        self.ratio = viewport.device_pixel_ratio;
        self.cell = terminal_cell();
        *self.events.0.lock().unwrap() = Some(sink.clone());
        self.inner.start(viewport, sink)
    }

    fn set_viewport(&mut self, viewport: Viewport) -> Result<(), RendererError> {
        let cell = terminal_cell();
        if let (false, Some(before), Some(after)) = (self.fixed, self.cell, cell) {
            self.ratio = next_ratio(self.ratio, before.height_px, after.height_px);
        }
        self.cell = cell.or(self.cell);
        self.inner.set_viewport(viewport.with_device_pixel_ratio(self.ratio))
    }

    fn input(&mut self, event: InputEvent) -> Result<(), RendererError> {
        self.inner.input(event)
    }

    fn set_activity(&mut self, activity: Activity) -> Result<(), RendererError> {
        self.inner.set_activity(activity)
    }

    fn request_full_frame(&mut self) -> Result<(), RendererError> {
        self.inner.request_full_frame()
    }

    fn command(&mut self, command: Command) -> Result<(), RendererError> {
        self.inner.command(command)
    }

    fn stop(&mut self) -> Result<(), RendererError> {
        self.inner.stop()
    }
}

#[cfg(test)]
mod tests {
    use super::next_ratio;

    #[test]
    fn a_display_with_a_different_scale_changes_the_ratio() {
        assert_eq!(next_ratio(1.0, 18, 36), 2.0);
        assert_eq!(next_ratio(1.0, 18, 35), 2.0);
        assert_eq!(next_ratio(2.0, 36, 18), 1.0);
        assert_eq!(next_ratio(2.0, 35, 18), 1.0);
    }

    #[test]
    fn a_font_zoom_keeps_the_ratio() {
        let mut ratio = 1.0;
        for step in [18, 20, 23, 26, 30, 34, 40].windows(2) {
            ratio = next_ratio(ratio, step[0], step[1]);
        }
        assert_eq!(ratio, 1.0);
        assert_eq!(next_ratio(2.0, 36, 22), 2.0);
        assert_eq!(next_ratio(2.0, 36, 36), 2.0);
        assert_eq!(next_ratio(1.0, 0, 18), 1.0);
    }
}
