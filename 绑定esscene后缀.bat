@echo off
chcp 936 >nul
setlocal EnableExtensions
title 绑定 .esscene 文件后缀到 BIM 可视化工作台

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
set "APP_DIR=%ROOT%\apps\desktop"
set "PROG_ID=BimVz.EssScene.1"

if /i "%~1"=="/u" goto unbind

set "ELECTRON_EXE=%APP_DIR%\node_modules\electron\dist\electron.exe"
if not exist "%ELECTRON_EXE%" (
  for /d %%D in ("%ROOT%\node_modules\.pnpm\electron@*") do (
    if exist "%%~fD\node_modules\electron\dist\electron.exe" (
      set "ELECTRON_EXE=%%~fD\node_modules\electron\dist\electron.exe"
    )
  )
)

if not exist "%ELECTRON_EXE%" (
  echo.
  echo   [错误] 未找到 Electron 运行时，请先执行一次 pnpm install 或运行 启动.bat。
  echo.
  if /i "%~1"=="/q" exit /b 1
  pause
  exit /b 1
)

set "OPEN_CMD=\"%ELECTRON_EXE%\" \"%APP_DIR%\" \"%%1\""
set "ICON_VAL=\"%ELECTRON_EXE%\",0"

reg add "HKCU\Software\Classes\.esscene" /ve /t REG_SZ /d "%PROG_ID%" /f >nul
if errorlevel 1 goto reg_error
reg add "HKCU\Software\Classes\.esscene\OpenWithProgids" /v "%PROG_ID%" /t REG_NONE /d "" /f >nul
reg add "HKCU\Software\Classes\%PROG_ID%" /ve /t REG_SZ /d "BIM 可视化工程场景 (.esscene)" /f >nul
reg add "HKCU\Software\Classes\%PROG_ID%\DefaultIcon" /ve /t REG_SZ /d "%ICON_VAL%" /f >nul
reg add "HKCU\Software\Classes\%PROG_ID%\Application" /v "ApplicationName" /t REG_SZ /d "BIM 可视化工作台" /f >nul
reg add "HKCU\Software\Classes\%PROG_ID%\Application" /v "ApplicationDescription" /t REG_SZ /d "BIM 可视化工程场景 (.esscene)" /f >nul
reg add "HKCU\Software\Classes\%PROG_ID%\shell" /ve /t REG_SZ /d "open" /f >nul
reg add "HKCU\Software\Classes\%PROG_ID%\shell\open" /ve /t REG_SZ /d "用 BIM 可视化工作台 打开" /f >nul
reg add "HKCU\Software\Classes\%PROG_ID%\shell\open" /v "FriendlyAppName" /t REG_SZ /d "BIM 可视化工作台" /f >nul
reg add "HKCU\Software\Classes\%PROG_ID%\shell\open\command" /ve /t REG_SZ /d "%OPEN_CMD%" /f >nul
if errorlevel 1 goto reg_error

where ie4uinit.exe >nul 2>nul
if not errorlevel 1 ie4uinit.exe -show >nul 2>nul

echo.
echo   [成功] 已将 .esscene 文件后缀绑定到 BIM 可视化工作台！
echo   启动命令: %OPEN_CMD%
echo   现在可以在资源管理器中直接双击任意 .esscene 文件打开。
echo   (如需解绑，可带参数运行: 绑定esscene后缀.bat /u)
echo.
if /i "%~1"=="/q" exit /b 0
pause
exit /b 0

:unbind
reg delete "HKCU\Software\Classes\.esscene" /f >nul 2>nul
reg delete "HKCU\Software\Classes\%PROG_ID%" /f >nul 2>nul
where ie4uinit.exe >nul 2>nul
if not errorlevel 1 ie4uinit.exe -show >nul 2>nul
echo.
echo   [完成] 已取消当前用户的 .esscene 后缀绑定。
echo.
if /i "%~1"=="/q" exit /b 0
pause
exit /b 0

:reg_error
echo.
echo   [错误] 写入注册表失败，请检查权限或安全软件拦截。
echo.
if /i "%~1"=="/q" exit /b 1
pause
exit /b 1
