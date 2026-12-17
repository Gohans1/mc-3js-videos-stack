Option Explicit

Dim shell, files, bunInstall, bunCandidate, bun
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
shell.CurrentDirectory = files.GetParentFolderName(WScript.ScriptFullName)

bun = "bun.exe"
bunInstall = shell.ExpandEnvironmentStrings("%BUN_INSTALL%")
If bunInstall <> "" And bunInstall <> "%BUN_INSTALL%" Then
  bunCandidate = bunInstall & "\bin\bun.exe"
  If files.FileExists(bunCandidate) Then
    bun = bunCandidate
  End If
End If
If bun = "bun.exe" Then
  bunCandidate = shell.ExpandEnvironmentStrings("%USERPROFILE%") & "\.bun\bin\bun.exe"
  If files.FileExists(bunCandidate) Then
    bun = bunCandidate
  End If
End If

shell.Run """" & bun & """ scripts/serve-dist.ts", 0, False
