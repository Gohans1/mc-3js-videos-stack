Option Explicit

Dim shell, files, root
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
root = files.GetParentFolderName(files.GetParentFolderName(files.GetParentFolderName(WScript.ScriptFullName)))
shell.CurrentDirectory = root

shell.Run """" & root & "\dist\bin\mc.exe"" camera-lab:serve", 0, False
