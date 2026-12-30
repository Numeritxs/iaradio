from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ThreadingHTTPServer(('0.0.0.0', 4173), SimpleHTTPRequestHandler).serve_forever()
