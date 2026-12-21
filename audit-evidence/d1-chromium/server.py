import http.server, sys, json, threading, urllib.parse, struct, zlib
hits = []
def png():
    raw = b'\x00\xff\x00\x00'
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 1, 1, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
PNG = png()
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        u = urllib.parse.urlparse(self.path); q = urllib.parse.parse_qs(u.query)
        if u.path == '/hits':
            b = json.dumps(hits).encode(); self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(b); return
        if u.path == '/reset':
            hits.clear(); self.send_response(204); self.end_headers(); return
        if u.path in ('/', '/page.html'):
            b = open('page.html','rb').read(); self.send_response(200); self.send_header('Content-Type','text/html'); self.end_headers(); self.wfile.write(b); return
        hits.append({'path': self.path, 'inm': self.headers.get('If-None-Match')})
        mode = q.get('mode', [''])[0]
        if mode == '404':
            self.send_response(404); self.send_header('Content-Length','0'); self.end_headers()
        elif mode == '503':
            self.send_response(503); self.send_header('Cache-Control','no-store'); self.send_header('Retry-After','1'); self.send_header('Content-Length','0'); self.end_headers()
        elif mode == 'ok':
            if self.headers.get('If-None-Match') == '"e1"':
                self.send_response(304); self.send_header('ETag','"e1"'); self.send_header('Cache-Control','private, no-cache'); self.end_headers(); return
            self.send_response(200); self.send_header('Content-Type','image/png'); self.send_header('ETag','"e1"'); self.send_header('Cache-Control','private, no-cache'); self.send_header('Content-Length', str(len(PNG))); self.end_headers(); self.wfile.write(PNG)
http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), H).serve_forever()
