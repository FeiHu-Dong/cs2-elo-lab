@echo off
chcp 65001 >nul
cd /d "%~dp0"
title ELO LAB - PWA 观将台自动采集
python server.py
if errorlevel 1 (
  echo.
  echo 启动失败：请确认已安装 Python 3（命令行能运行 python --version）。
  echo 也可以直接双击运行 collect.py（只采集并打开 ELO LAB）。
)
pause
