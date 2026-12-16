# Records the whole screen to an MP4 in your Videos folder, for Google's OAuth verification.
# Run it, follow docs/google-verification.md, then press Q in this window to stop.
# Needs ffmpeg (winget install Gyan.FFmpeg).
$ErrorActionPreference = 'Stop'
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { throw 'ffmpeg is not installed. Run: winget install Gyan.FFmpeg' }
$out = Join-Path ([Environment]::GetFolderPath('MyVideos')) ("Tentey-Google-verification-{0:yyyy-MM-dd-HHmm}.mp4" -f (Get-Date))
Write-Host "Recording the screen to $out"
Write-Host 'Press Q in this window to stop.'
# 30 fps, even dimensions, small file, plays everywhere (YouTube, Drive, QuickTime).
ffmpeg -hide_banner -loglevel warning -f gdigrab -framerate 30 -draw_mouse 1 -i desktop `
  -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -movflags +faststart $out
Write-Host "Saved: $out"
