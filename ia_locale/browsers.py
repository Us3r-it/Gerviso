"""Browser locali selezionabili senza accettare comandi dalla configurazione."""
import shutil
import subprocess
import webbrowser

BROWSERS = {
    'firefox': 'Firefox', 'google-chrome': 'Google Chrome',
    'chromium': 'Chromium', 'brave-browser': 'Brave',
    'microsoft-edge': 'Microsoft Edge', 'vivaldi': 'Vivaldi',
}

def available():
    return {k:v for k,v in BROWSERS.items() if shutil.which(k)}

def launch(url, choice):
    path = shutil.which(choice) if choice in BROWSERS else None
    if path:
        try:
            subprocess.Popen([path, url], start_new_session=True)
            return
        except OSError:
            pass
    webbrowser.open(url)
