using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

internal static class Serve
{
    private static readonly Dictionary<string, string> Shell = new Dictionary<string, string>(StringComparer.Ordinal) {
        {"index.html", "text/html; charset=utf-8"}, {"style.css", "text/css; charset=utf-8"},
        {"ui.mjs", "text/javascript; charset=utf-8"}, {"model.mjs", "text/javascript; charset=utf-8"},
        {"store.mjs", "text/javascript; charset=utf-8"}, {"demo.mjs", "text/javascript; charset=utf-8"},
        {"offline.mjs", "text/javascript; charset=utf-8"}, {"focus.mjs", "text/javascript; charset=utf-8"},
        {"market.mjs", "text/javascript; charset=utf-8"}, {"nav.mjs", "text/javascript; charset=utf-8"},
        {"portfolio.mjs", "text/javascript; charset=utf-8"}, {"quotes.mjs", "text/javascript; charset=utf-8"},
        {"planning.mjs", "text/javascript; charset=utf-8"}, {"ledger.mjs", "text/javascript; charset=utf-8"},
        
        {"chi_sim.traineddata.gz", "application/gzip"}, {"ocr-core.js", "text/javascript; charset=utf-8"}, {"ocr-engine.mjs", "text/javascript; charset=utf-8"}, {"ocr-notices.txt", "text/plain"}, {"ocr-worker.js", "text/javascript; charset=utf-8"}, {"recognition.mjs", "text/javascript; charset=utf-8"},
        {"activity-ui.mjs", "text/javascript; charset=utf-8"}, {"activity.mjs", "text/javascript; charset=utf-8"}, {"bills.mjs", "text/javascript; charset=utf-8"}, {"xlsx-bills.mjs", "text/javascript; charset=utf-8"},
        {"backup.mjs", "text/javascript; charset=utf-8"}, {"sw.js", "text/javascript; charset=utf-8"},
        {"shell-release.js", "text/javascript; charset=utf-8"}, {"manifest.webmanifest", "application/manifest+json"},
        {"icon-192.png", "image/png"}, {"icon-512.png", "image/png"}
    };
    private static readonly string App = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "app"));
    private static readonly SemaphoreSlim Slots = new SemaphoreSlim(24);

    public static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        try {
            if (args.Length == 1 && args[0] == "--setup-iphone") {
                args = PhoneSetup.Prepare();
                if (args == null) return 0;
            }
            if (args.Length == 3 && (args[0] == "--create-phone-certificate" || args[0] == "--check-phone-certificate")) {
                IPAddress certificateAddress;
                if (!IPAddress.TryParse(args[1], out certificateAddress) || !IsPrivate(certificateAddress))
                    throw new ArgumentException("只可为本机或私网 IPv4 地址创建手机入口。");
                if (args[0] == "--create-phone-certificate") PhoneCertificate.Create(certificateAddress, args[2]);
                else using (PhoneCertificate.Load(certificateAddress, args[2])) { }
                return 0;
            }
            bool tls = args.Length > 0 && args[0] == "--iphone";
            IPAddress address = IPAddress.Loopback;
            int port = tls ? 18443 : 18746;
            X509Certificate2 certificate = null;
            if (tls) {
                if (args.Length != 3 || !IPAddress.TryParse(args[1], out address) || !IsPrivate(address))
                    throw new ArgumentException("手机入口仅支持电脑的局域网 IPv4 地址。");
                certificate = Directory.Exists(args[2]) ? PhoneCertificate.Load(address, args[2]) : FindCertificate(args[2]);
            } else if (args.Length > 0 && !(args.Length == 1 && args[0] == "--no-open")) {
                throw new ArgumentException("未知启动选项。");
            }
            string host = address + ":" + port;
            string url = (tls ? "https://" : "http://") + host + "/";
            foreach (string file in Shell.Keys) {
                if (!File.Exists(Path.Combine(App, file)) && file != "backup.mjs") throw new IOException("应用文件缺失，请完整解压正式版安装包。");
            }
            var listener = new TcpListener(address, port);
            listener.Start(24);
            Console.WriteLine(url);
            Console.WriteLine("积流已启动。应用显示已准备离线使用后，即可关闭此窗口。");
            if (!tls && args.Length == 0) {
                try { Process.Start(url); } catch { Console.WriteLine("请复制上方地址到 Edge 或 Chrome。"); }
            }
            while (true) {
                TcpClient client = listener.AcceptTcpClient();
                if (!Slots.Wait(0)) { client.Close(); continue; }
                Task.Run(() => Handle(client, certificate, host));
            }
        } catch (Exception e) {
            Console.Error.WriteLine("启动失败：" + e.Message);
            return 1;
        }
    }

    private static X509Certificate2 FindCertificate(string thumbprint)
    {
        using (var store = new X509Store(StoreName.My, StoreLocation.CurrentUser)) {
            store.Open(OpenFlags.ReadOnly);
            var found = store.Certificates.Find(X509FindType.FindByThumbprint, thumbprint, false);
            if (found.Count == 1 && found[0].HasPrivateKey && found[0].NotAfter > DateTime.Now) return found[0];
        }
        throw new InvalidOperationException("未找到有效的网站证书，请重新运行 iPhone 设置。");
    }

    internal static bool IsPrivate(IPAddress address)
    {
        byte[] a = address.GetAddressBytes();
        return address.Equals(IPAddress.Loopback) || (a.Length == 4 && (a[0] == 10 || (a[0] == 172 && a[1] >= 16 && a[1] <= 31) || (a[0] == 192 && a[1] == 168)));
    }

    private static void Handle(TcpClient client, X509Certificate2 certificate, string host)
    {
        try {
            using (client) {
                client.ReceiveTimeout = client.SendTimeout = 5000;
                using (var socket = client.GetStream()) {
                    if (certificate == null) ReadAndRespond(socket, host);
                    else using (var tls = new SslStream(socket, false)) {
                        tls.AuthenticateAsServer(certificate, false, SslProtocols.Tls12, false);
                        ReadAndRespond(tls, host);
                    }
                }
            }
        } catch (IOException) { }
        catch (AuthenticationException) { }
        catch (SocketException) { }
        finally { Slots.Release(); }
    }

    private static void ReadAndRespond(Stream stream, string host)
    {
        var header = new byte[8192];
        int length = 0;
        var wait = Stopwatch.StartNew();
        while (length < header.Length && wait.ElapsedMilliseconds < 6500) {
            int next = stream.ReadByte();
            if (next < 0) return;
            header[length++] = (byte)next;
            if (length >= 4 && header[length-4] == 13 && header[length-3] == 10 && header[length-2] == 13 && header[length-1] == 10) break;
        }
        if (length == header.Length || wait.ElapsedMilliseconds >= 6500) return;
        var lines = Encoding.ASCII.GetString(header, 0, length).Split(new[] {"\r\n"}, StringSplitOptions.None);
        var request = lines[0].Split(' ');
        if (request.Length != 3 || !Array.Exists(lines, line => String.Equals(line.Trim(), "Host: " + host, StringComparison.OrdinalIgnoreCase))) {
            Reply(stream, "400 Bad Request", "text/plain", null, false); return;
        }
        bool head = request[0] == "HEAD";
        if (!head && request[0] != "GET") { Reply(stream, "405 Method Not Allowed", "text/plain", null, false); return; }
        string path = request[1].Split('?')[0];
        string file = path == "/" ? "index.html" : path.StartsWith("/", StringComparison.Ordinal) ? path.Substring(1) : "";
        string mime;
        if (!Shell.TryGetValue(file, out mime)) { Reply(stream, "404 Not Found", "text/plain", null, head); return; }
        string asset = Path.Combine(App, file);
        if (!File.Exists(asset)) { Reply(stream, "404 Not Found", "text/plain", null, head); return; }
        Reply(stream, "200 OK", mime, File.ReadAllBytes(asset), head);
    }

    private static void Reply(Stream stream, string code, string mime, byte[] content, bool head)
    {
        int size = content == null ? 0 : content.Length;
        byte[] header = Encoding.ASCII.GetBytes("HTTP/1.1 " + code + "\r\nContent-Type: " + mime + "\r\nContent-Length: " + size +
            "\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\nConnection: close\r\n\r\n");
        stream.Write(header, 0, header.Length);
        if (size > 0 && !head) stream.Write(content, 0, size);
        stream.Flush();
    }
}
