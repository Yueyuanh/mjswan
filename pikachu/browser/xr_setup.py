"""Serve a short certificate setup page for local Vision Pro debugging."""

from __future__ import annotations

import argparse
import html
import plistlib
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parents[1]


def certificate_profile(certificate: bytes) -> bytes:
    identifier = "local.pikachu.xr.debug"
    return plistlib.dumps(
        {
            "PayloadType": "Configuration",
            "PayloadVersion": 1,
            "PayloadIdentifier": identifier,
            "PayloadUUID": str(uuid.uuid4()),
            "PayloadDisplayName": "Pikachu XR Local Debug CA",
            "PayloadDescription": "Trust the local Pikachu XR HTTPS debug server.",
            "PayloadContent": [
                {
                    "PayloadType": "com.apple.security.root",
                    "PayloadVersion": 1,
                    "PayloadIdentifier": identifier + ".root",
                    "PayloadUUID": str(uuid.uuid4()),
                    "PayloadDisplayName": "Pikachu XR Local Debug CA",
                    "PayloadContent": certificate,
                }
            ],
        }
    )


def make_server(ca: Path, *, host: str, port: int, xr_port: int = 8443):
    profile = certificate_profile(ca.read_bytes())

    class SetupHandler(BaseHTTPRequestHandler):
        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):
            path = urlsplit(self.path).path
            if path == "/":
                hostname = (
                    urlsplit("//" + self.headers.get("Host", "localhost")).hostname
                    or "localhost"
                )
                if ":" in hostname:
                    hostname = f"[{hostname}]"
                xr_url = html.escape(f"https://{hostname}:{xr_port}/", quote=True)
                body = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pikachu XR 连接引导</title>
<style>
body{{font:18px/1.7 system-ui,sans-serif;background:#eef3fa;color:#19283d;margin:0;padding:24px}}
main{{max-width:620px;margin:24px auto;background:white;padding:28px;border-radius:22px}}
h1{{font-size:28px;line-height:1.3}}a{{color:#1463cb}}
.button{{display:block;background:#1463cb;color:white;text-decoration:none;text-align:center;
padding:18px;margin:24px 0;border-radius:14px;font-weight:600}}
.secondary{{background:#e7effb;color:#164d91}}li{{margin:14px 0}}
</style></head><body><main>
<h1>Pikachu XR 连接引导</h1>
<p>第一次连接，需要让 Vision Pro 信任这台电脑的调试证书。</p>
<a class="button" href="/install.mobileconfig">① 安装调试证书</a>
<ol>
<li>点击上面的按钮。Safari 询问是否下载“配置描述文件”时，选择“允许”。</li>
<li>打开 Settings，找到 Profile Downloaded，点击 Install。
也可到 General → VPN &amp; Device Management 查找 Pikachu XR Local Debug CA。</li>
<li>在 Settings → General → About → Certificate Trust Settings 中，
为 Pikachu XR Local Debug CA 开启完全信任。</li>
<li>回到这个网页，点击下面的按钮进入调试网站。</li>
</ol>
<a class="button secondary" href="{xr_url}">② 打开 XR 调试网站</a>
<p>若系统显示“已下载描述文件”，下载步骤已经完成，请继续到设置中安装。
下载后请尽快安装，Apple 会在八分钟后清除尚未安装的描述文件。</p>
<p>若系统明确禁止安装，请记下完整提示。设备管理策略可能限制描述文件安装。</p>
</main></body></html>""".encode()
                content_type = "text/html; charset=utf-8"
            elif path == "/install.mobileconfig":
                body = profile
                content_type = "application/x-apple-aspen-config"
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

    return ThreadingHTTPServer((host, port), SetupHandler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--ca", type=Path, default=HERE / ".cache/xr_tls/public/pikachu-xr-ca.cer"
    )
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8444)
    parser.add_argument("--xr-port", type=int, default=8443)
    args = parser.parse_args()
    server = make_server(args.ca, host=args.host, port=args.port, xr_port=args.xr_port)
    print(f"XR setup: http://<LAN-IP>:{server.server_port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
