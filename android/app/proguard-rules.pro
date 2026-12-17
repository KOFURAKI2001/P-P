# Keep PadGrid Android entry points if minification is enabled in release builds.
-keep class com.padgrid.overlay.MainActivity { *; }
-keep class com.padgrid.overlay.PadGridAccessibilityService { *; }
-keep class com.padgrid.overlay.ScreenCaptureService { *; }
