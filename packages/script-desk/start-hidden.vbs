Option Explicit

Dim shell, files, bun
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
shell.CurrentDirectory = files.GetParentFolderName(WScript.ScriptFullName)

If WScript.Arguments.Count > 0 Then
  shell.Environment("PROCESS")("SCRIPT_DESK_TAILNET_ORIGIN") = WScript.Arguments(0)
End If

bun = shell.ExpandEnvironmentStrings("%USERPROFILE%") & "\.bun\bin\bun.exe"
shell.Run """" & bun & """ server.ts", 0, False
