@echo off
rem SPDX-License-Identifier: MIT
setlocal
if not defined VERSYNC_NODE goto missing
if not defined VERSYNC_CLI goto missing
rem VS Code's desktop executable behaves as Node.js only when this variable is set.
set "ELECTRON_RUN_AS_NODE=1"
"%VERSYNC_NODE%" "%VERSYNC_CLI%" %*
exit /b %ERRORLEVEL%
:missing
echo versync: this command needs a VS Code session with Versync. Open a new integrated terminal. 1>&2
exit /b 3
