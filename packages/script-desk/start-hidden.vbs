Option Explicit

Dim shell, files, bunInstall, bunCandidate, bun
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
shell.CurrentDirectory = files.GetParentFolderName(WScript.ScriptFullName)

If WScript.Arguments.Count > 0 Then
  shell.Environment("PROCESS")("SCRIPT_DESK_TAILNET_ORIGIN") = WScript.Arguments(0)
End If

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

Dim dataDir, logFile
dataDir = files.BuildPath(shell.CurrentDirectory, ".data")
If Not files.FolderExists(dataDir) Then
  files.CreateFolder(dataDir)
End If
logFile = files.BuildPath(dataDir, "server.log")

If Not files.FileExists(files.BuildPath(shell.CurrentDirectory, "dist\index.html")) Then
  shell.Run "cmd.exe /c """"" & bun & """ run build > """ & logFile & """ 2>&1""", 0, True
End If

shell.Run "cmd.exe /c """"" & bun & """ server.ts >> """ & logFile & """ 2>&1""", 0, False
