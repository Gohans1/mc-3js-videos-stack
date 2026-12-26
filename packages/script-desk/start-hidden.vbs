' Starts Script Desk without a window: wscript start-hidden.vbs [https://<name>.ts.net]
' Its output is added to .data\server.log. Build it once first: mc blood build script_desk script_page
Option Explicit

Dim shell, files, here, root, program, page, dataDir
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
here = files.GetParentFolderName(WScript.ScriptFullName)
root = files.GetParentFolderName(files.GetParentFolderName(here))
program = files.BuildPath(root, "dist\bin\script_desk.exe")
page = files.BuildPath(root, "dist\pages\script_page\page.wasm")
dataDir = files.BuildPath(here, ".data")

If Not (files.FileExists(program) And files.FileExists(page)) Then
  WScript.Echo "Script Desk is not built yet. In " & root & " run:" & vbCrLf & "dist\bin\mc.exe blood build script_desk script_page"
  WScript.Quit 1
End If

If WScript.Arguments.Count > 0 Then
  shell.Environment("PROCESS")("SCRIPT_DESK_TAILNET_ORIGIN") = WScript.Arguments(0)
End If
If Not files.FolderExists(dataDir) Then files.CreateFolder dataDir

shell.CurrentDirectory = root
shell.Run "cmd.exe /c """"" & program & """ >> """ & files.BuildPath(dataDir, "server.log") & """ 2>&1""", 0, False
