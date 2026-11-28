"""Minimal local server for the Reonic Field Appraisal app (/phone route)."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote
import os

APP_DIR = Path(__file__).resolve().parent
ROOT_DIR = APP_DIR.parent
IMAGES_DIR = ROOT_DIR / "Hackathon Images"
DATA_DIR = ROOT_DIR / "data_reonic_big_hack"


class ReonicAppHandler(SimpleHTTPRequestHandler):
    def translate_path(self, path: str) -> str:
        clean = unquote(path.split("?", 1)[0].split("#", 1)[0])

        # SPA routes -> serve app/index.html or app/desktop.html
        if clean in ("/", "/phone", "/phone/", "/appraisal", "/appraisal/"):
            return str(APP_DIR / "index.html")

        if clean in ("/desktop", "/desktop/") or clean.startswith("/desktop/"):
            return str(APP_DIR / "desktop.html")

        if clean in ("/checklist", "/checklist/", "/checkpoint", "/checkpoint/") or clean.startswith("/checklist/"):
            return str(APP_DIR / "checklist.html")

        # Real hackathon sample assets (optional demo mode)
        if clean.startswith("/assets/photos/"):
            rel = clean.removeprefix("/assets/photos/").lstrip("/")
            return str(IMAGES_DIR / rel)

        if clean.startswith("/assets/data/"):
            rel = clean.removeprefix("/assets/data/").lstrip("/")
            return str(DATA_DIR / rel)

        rel = clean.lstrip("/")
        candidate = APP_DIR / rel
        if candidate.is_file():
            return str(candidate)
        return str(APP_DIR / "index.html")

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format, *args):
        print(f"[reonic-app] {self.address_string()} - {format % args}")


def main():
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("0.0.0.0", port), ReonicAppHandler)
    print(f"Reonic Field Appraisal running at http://localhost:{port}/phone")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
