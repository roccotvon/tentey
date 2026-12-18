/**
 * A small PowerShell loop that asks Windows' audio system (WASAPI) which apps have a microphone
 * stream open right now, and reads the titles of browser and meeting-app windows so a call can be
 * named ("Google Meet", "Zoom"). Every 3 seconds it prints one line of JSON:
 * {"mic":["chrome","Discord"],"titles":["Meet - abc-defg-hij - Google Chrome"]}
 *
 * This replaces the microphone history in the registry, which some Windows 11 builds no longer
 * keep up to date. It never listens to any audio; it only asks which apps hold the microphone.
 */
export const MIC_PROBE = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
namespace TenteyProbe {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
  }
  [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int Item(int index, out IMMDevice device);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
  }
  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    [PreserveSig] int GetAudioSessionControl(IntPtr a, int b, out IntPtr c);
    [PreserveSig] int GetSimpleAudioVolume(IntPtr a, int b, out IntPtr c);
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e);
  }
  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    [PreserveSig] int GetCount(out int n);
    [PreserveSig] int GetSession(int i, out IAudioSessionControl2 s);
  }
  [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    [PreserveSig] int GetState(out int state);
    [PreserveSig] int GetDisplayName(out IntPtr s);
    [PreserveSig] int SetDisplayName(IntPtr a, IntPtr b);
    [PreserveSig] int GetIconPath(out IntPtr s);
    [PreserveSig] int SetIconPath(IntPtr a, IntPtr b);
    [PreserveSig] int GetGroupingParam(out Guid g);
    [PreserveSig] int SetGroupingParam(IntPtr a, IntPtr b);
    [PreserveSig] int RegisterAudioSessionNotification(IntPtr a);
    [PreserveSig] int UnregisterAudioSessionNotification(IntPtr a);
    [PreserveSig] int GetSessionIdentifier(out IntPtr s);
    [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr s);
    [PreserveSig] int GetProcessId(out uint pid);
  }
  public static class Mic {
    public static uint[] Users() {
      var pids = new List<uint>();
      var en = (IMMDeviceEnumerator)new MMDeviceEnumerator();
      IMMDeviceCollection devs;
      if (en.EnumAudioEndpoints(1, 1, out devs) != 0) return pids.ToArray();
      int n; devs.GetCount(out n);
      var iid = typeof(IAudioSessionManager2).GUID;
      for (int i = 0; i < n; i++) {
        IMMDevice dev; if (devs.Item(i, out dev) != 0) continue;
        object o; if (dev.Activate(ref iid, 23, IntPtr.Zero, out o) != 0) continue;
        var mgr = (IAudioSessionManager2)o;
        IAudioSessionEnumerator se; if (mgr.GetSessionEnumerator(out se) != 0) continue;
        int c; se.GetCount(out c);
        for (int j = 0; j < c; j++) {
          IAudioSessionControl2 s; if (se.GetSession(j, out s) != 0) continue;
          int state; s.GetState(out state);
          uint pid; s.GetProcessId(out pid);
          if (state == 1 && pid != 0 && !pids.Contains(pid)) pids.Add(pid);
        }
      }
      return pids.ToArray();
    }
  }
}
'@
$self = [int]$env:TENTEY_PID
while ($true) {
  $mic = @()
  try {
    foreach ($procId in [TenteyProbe.Mic]::Users()) {
      if ($procId -eq $self) { continue }
      $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
      if ($p) { $mic += $p.ProcessName }
    }
  } catch {}
  $titles = @(Get-Process -Name chrome,msedge,firefox,brave,opera,vivaldi,arc,Zoom,ms-teams,Teams,slack,Discord,Webex -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | ForEach-Object { $_.MainWindowTitle })
  [Console]::Out.WriteLine((@{ mic = @($mic | Select-Object -Unique); titles = $titles } | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 600
}
`;
