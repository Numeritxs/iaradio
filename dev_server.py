from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
from urllib.request import urlopen
import json
import xml.etree.ElementTree as ET

class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == '/api/nowplaying':
            mount = parse_qs(parsed.query).get('mount', [''])[0]
            if not mount.startswith('LOS40') or not mount.endswith('AAC'):
                self.send_error(400)
                return
            url = f'https://np.tritondigital.com/public/nowplaying?mountName={mount}&numberToFetch=1&eventType=track'
            try:
                with urlopen(url, timeout=8) as response:
                    root = ET.fromstring(response.read())
                props = {p.attrib.get('name'): p.text or '' for p in root.findall('.//property')}
                payload = json.dumps({'artist': props.get('track_artist_name', ''), 'title': props.get('cue_title', ''), 'cover': props.get('track_cover_url', '')}).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Content-Length', str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
            except Exception as error:
                self.send_error(502, str(error))
            return
        super().do_GET()

ThreadingHTTPServer(('0.0.0.0', 4173), Handler).serve_forever()
