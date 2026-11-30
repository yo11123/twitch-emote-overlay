@echo off
rem Reads the Twitch account linked to OBS (name only) and opens the settings page.
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0tools\open-settings.ps1"
