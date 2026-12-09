package br.com.stockline.agentes;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.journeyapps.barcodescanner.ScanContract;
import com.journeyapps.barcodescanner.ScanOptions;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Collections;
import java.util.Date;
import java.util.Locale;

public class MainActivity extends AppCompatActivity {

    // Cores da marca — iguais às do painel do PC (tema claro)
    private static final int BG = 0xFFF5F8F6;
    private static final int CARD = 0xFFFFFFFF;
    private static final int LINE = 0xFFD7E2DC;
    private static final int ACCENT = 0xFF164E3B;
    private static final int ACCENT_DARK = 0xFF1F8F5F;
    private static final int TEXT = 0xFF12211B;
    private static final int MUTED = 0xFF4E665C;

    private static final String PREFS = "central";
    private static final String KEY_URL = "endereco";
    // Central na nuvem: o agente roda no servidor e funciona sem o computador ligado
    private static final String NUVEM_URL = "https://agentes.stockline.com.br/nuvem";
    private static final int FILECHOOSER_RESULTCODE = 101;
    private static final int PERMISSION_REQ_CODE = 202;

    private FrameLayout root;
    private View entryView;
    private WebView webView;
    private FrameLayout swipeRefresh;
    private ProgressBar progressBar;
    private EditText addressInput;
    private TextView entryError;
    private ValueCallback<Uri[]> uploadMessage;
    private String cameraPhotoPath;
    private String lastFailedUrl = null;

    private final ActivityResultLauncher<ScanOptions> qrLauncher = registerForActivityResult(new ScanContract(), result -> {
        if (result == null || result.getContents() == null) return;
        String url = normalize(result.getContents());
        if (!isValid(url)) {
            showEntryError("Esse QR code não é de uma Central. Use o QR que aparece em Acesso remoto, no computador.");
            return;
        }
        connect(url);
    });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        WindowInsetsControllerCompat barras = new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        barras.setAppearanceLightStatusBars(true);
        barras.setAppearanceLightNavigationBars(true);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        setContentView(root);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsetsCompat.CONSUMED;
        });

        buildWebView();
        buildEntryScreen();

        String saved = prefs().getString(KEY_URL, "");
        Uri data = getIntent() != null ? getIntent().getData() : null;
        if (data != null && isValid(data.toString())) {
            connect(data.toString());
        } else if (!saved.isEmpty()) {
            showWeb();
            webView.loadUrl(saved);
        } else {
            showEntry();
        }
    }

    // ---------- Tela de entrada (link ou QR code) ----------

    private int dp(float v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    private GradientDrawable rounded(int fill, int stroke, float radiusDp) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(fill);
        g.setCornerRadius(dp(radiusDp));
        if (stroke != 0) g.setStroke(dp(1), stroke);
        return g;
    }

    private Button button(String label, boolean primary) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(16);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(primary ? 0xFFFFFFFF : TEXT);
        b.setBackground(rounded(primary ? ACCENT : CARD, primary ? 0 : LINE, 12));
        b.setPadding(dp(16), dp(14), dp(16), dp(14));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(12);
        b.setLayoutParams(lp);
        return b;
    }

    private TextView text(String s, float size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(size);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private void buildEntryScreen() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(BG);

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setPadding(dp(24), dp(48), dp(24), dp(32));

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher);
        LinearLayout.LayoutParams llp = new LinearLayout.LayoutParams(dp(84), dp(84));
        llp.bottomMargin = dp(16);
        logo.setLayoutParams(llp);
        col.addView(logo);

        TextView title = text(getString(R.string.app_name), 26, TEXT, true);
        title.setGravity(Gravity.CENTER);
        col.addView(title);

        TextView sub = text("Use o agente direto do celular, com ou sem o computador.", 15, MUTED, false);
        sub.setGravity(Gravity.CENTER);
        sub.setPadding(0, dp(8), 0, dp(28));
        col.addView(sub);

        // Cartão da nuvem (sem computador): é o caminho principal
        LinearLayout nuvem = new LinearLayout(this);
        nuvem.setOrientation(LinearLayout.VERTICAL);
        nuvem.setBackground(rounded(CARD, ACCENT_DARK, 16));
        nuvem.setPadding(dp(18), dp(18), dp(18), dp(18));
        LinearLayout.LayoutParams np = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        np.bottomMargin = dp(14);
        nuvem.setLayoutParams(np);
        nuvem.addView(text("Usar sem computador", 17, TEXT, true));
        TextView nuvemHelp = text("O agente trabalha na nuvem: pesquisa, lê e responde e-mails, cuida da agenda, cria arquivos e faz tarefas agendadas — mesmo com o app fechado.", 14, MUTED, false);
        nuvemHelp.setPadding(0, dp(6), 0, 0);
        nuvem.addView(nuvemHelp);
        Button usarNuvem = button("☁️  Usar na nuvem", true);
        usarNuvem.setOnClickListener(v -> connect(NUVEM_URL));
        nuvem.addView(usarNuvem);
        col.addView(nuvem);

        TextView ou = text("Ou conecte ao seu computador (para o agente usar os programas e arquivos do PC):", 14, MUTED, false);
        ou.setPadding(dp(4), dp(4), dp(4), dp(10));
        col.addView(ou);

        // Cartão com o QR code
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(rounded(CARD, LINE, 16));
        card.setPadding(dp(18), dp(18), dp(18), dp(18));
        card.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        card.addView(text("1. Ler o QR code", 17, TEXT, true));
        TextView qrHelp = text("No computador, abra a Central → Acesso remoto. Aponte a câmera para o QR code que aparece lá.", 14, MUTED, false);
        qrHelp.setPadding(0, dp(6), 0, 0);
        card.addView(qrHelp);
        Button scan = button("📷  Ler QR code", false);
        scan.setOnClickListener(v -> startQrScan());
        card.addView(scan);
        col.addView(card);

        // Cartão com o link digitado
        LinearLayout card2 = new LinearLayout(this);
        card2.setOrientation(LinearLayout.VERTICAL);
        card2.setBackground(rounded(CARD, LINE, 16));
        card2.setPadding(dp(18), dp(18), dp(18), dp(18));
        LinearLayout.LayoutParams c2 = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        c2.topMargin = dp(14);
        card2.setLayoutParams(c2);

        card2.addView(text("2. Ou digite o link", 17, TEXT, true));
        TextView linkHelp = text("O link também aparece em Acesso remoto (ex.: central-1a2b3c4d.stockline.com.br).", 14, MUTED, false);
        linkHelp.setPadding(0, dp(6), 0, dp(10));
        card2.addView(linkHelp);

        addressInput = new EditText(this);
        addressInput.setSingleLine(true);
        addressInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        addressInput.setImeOptions(EditorInfo.IME_ACTION_GO);
        addressInput.setHint("central-xxxx.stockline.com.br");
        addressInput.setHintTextColor(0xFF7C968C);
        addressInput.setTextColor(TEXT);
        addressInput.setTextSize(16);
        addressInput.setBackground(rounded(CARD, LINE, 10));
        addressInput.setPadding(dp(14), dp(12), dp(14), dp(12));
        addressInput.setOnEditorActionListener((v, actionId, ev) -> {
            if (actionId == EditorInfo.IME_ACTION_GO) { connectFromInput(); return true; }
            return false;
        });
        card2.addView(addressInput);

        Button go = button("Conectar", false);
        go.setOnClickListener(v -> connectFromInput());
        card2.addView(go);
        col.addView(card2);

        entryError = text("", 14, 0xFFC2372B, false);
        entryError.setGravity(Gravity.CENTER);
        entryError.setPadding(0, dp(14), 0, 0);
        entryError.setVisibility(View.GONE);
        col.addView(entryError);

        TextView foot = text("O link e o acesso ficam salvos neste celular. Para trocar depois, toque em Voltar na tela inicial do app.", 12, 0xFF7C968C, false);
        foot.setGravity(Gravity.CENTER);
        foot.setPadding(0, dp(24), 0, 0);
        col.addView(foot);

        scroll.addView(col);
        entryView = scroll;
        root.addView(entryView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void showEntry() {
        String saved = prefs().getString(KEY_URL, "");
        addressInput.setText(saved.replaceFirst("^https://", ""));
        entryError.setVisibility(View.GONE);
        entryView.setVisibility(View.VISIBLE);
        swipeRefresh.setVisibility(View.GONE);
        progressBar.setVisibility(View.GONE);
    }

    private void showWeb() {
        entryView.setVisibility(View.GONE);
        swipeRefresh.setVisibility(View.VISIBLE);
    }

    private void showEntryError(String msg) {
        showEntry();
        entryError.setText(msg);
        entryError.setVisibility(View.VISIBLE);
    }

    private void startQrScan() {
        ScanOptions o = new ScanOptions();
        o.setDesiredBarcodeFormats(ScanOptions.QR_CODE);
        o.setPrompt("Aponte para o QR code da tela Acesso remoto da Central");
        o.setBeepEnabled(false);
        o.setOrientationLocked(false);
        qrLauncher.launch(o);
    }

    private void connectFromInput() {
        String url = normalize(addressInput.getText().toString());
        if (!isValid(url)) {
            entryError.setText("Link inválido. Confira e digite de novo.");
            entryError.setVisibility(View.VISIBLE);
            return;
        }
        connect(url);
    }

    private void connect(String url) {
        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) imm.hideSoftInputFromWindow(root.getWindowToken(), 0);
        prefs().edit().putString(KEY_URL, url).apply();
        showWeb();
        webView.loadUrl(url);
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private static String normalize(String raw) {
        String u = raw == null ? "" : raw.trim();
        if (u.isEmpty()) return "";
        if (!u.startsWith("http://") && !u.startsWith("https://")) u = "https://" + u;
        while (u.endsWith("/") && u.length() > 8) u = u.substring(0, u.length() - 1);
        return u;
    }

    private static boolean isValid(String url) {
        if (url == null || url.isEmpty() || !URLUtil.isValidUrl(url)) return false;
        Uri u = Uri.parse(url);
        String h = u.getHost();
        return h != null && h.contains(".") && ("https".equals(u.getScheme()) || "http".equals(u.getScheme()));
    }

    private boolean isOwnHost(String host) {
        if (host == null) return false;
        String saved = prefs().getString(KEY_URL, "");
        String savedHost = saved.isEmpty() ? null : Uri.parse(saved).getHost();
        return host.endsWith("stockline.com.br") || host.equals("localhost") || host.equals("127.0.0.1") || host.equals("10.0.2.2")
                || (savedHost != null && host.equalsIgnoreCase(savedHost));
    }

    // ---------- Painel da Central (WebView) ----------

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void buildWebView() {
        // O painel tem rolagem própria (conversas, listas): o WebView ocupa a tela inteira, sem "puxar para atualizar",
        // que deixava a área do painel com altura zero e atrapalhava rolar a conversa para cima.
        swipeRefresh = new FrameLayout(this);
        webView = new WebView(this);
        webView.setBackgroundColor(BG);
        swipeRefresh.addView(webView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setVisibility(View.GONE);

        root.addView(swipeRefresh, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(progressBar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(false); // links "nova aba" abrem no próprio app
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        // Identidade fixa deste celular: a Central reconhece o mesmo aparelho em vez de criar um novo a cada entrada
        String dev = prefs().getString("aparelho", "");
        if (dev.isEmpty()) { dev = java.util.UUID.randomUUID().toString(); prefs().edit().putString("aparelho", dev).apply(); }
        String model = (Build.MANUFACTURER + " " + Build.MODEL).replaceAll("[^A-Za-z0-9 ._-]", "").trim();
        s.setUserAgentString(s.getUserAgentString() + " CentralMobileApp/4.1 (dev=" + dev + "; nome=" + model + ")");

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new Bridge(), "CentralApp");
        // Aplica as correções já no início de cada página (antes de desenhar), quando o aparelho suporta
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            try { WebViewCompat.addDocumentStartJavaScript(webView, BLOB_JS, Collections.singleton("*")); } catch (Exception ignored) { }
        }

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if (("http".equals(scheme) || "https".equals(scheme)) && isOwnHost(uri.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri)); // WhatsApp, e-mail, mapas, sites externos
                } catch (Exception ignored) { }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                progressBar.setVisibility(View.VISIBLE);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progressBar.setVisibility(View.GONE);
                                CookieManager.getInstance().flush();
                // Downloads gerados no próprio painel (planilhas, PDFs, arquivos "blob:") passam pelo app
                view.evaluateJavascript(BLOB_JS, null);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame()) return;
                                progressBar.setVisibility(View.GONE);
                lastFailedUrl = request.getUrl().toString();
                view.loadDataWithBaseURL("about:blank", errorPage(lastFailedUrl), "text/html", "utf-8", null);
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progressBar.setProgress(newProgress);
                if (newProgress >= 100) progressBar.setVisibility(View.GONE);
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                // Microfone/câmera pedidos pelo painel (ex.: falar com o agente)
                runOnUiThread(() -> request.grant(request.getResources()));
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams params) {
                if (uploadMessage != null) uploadMessage.onReceiveValue(null);
                uploadMessage = filePathCallback;

                Intent takePicture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                File photoFile = null;
                boolean camOk = ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
                if (camOk) {
                    try { photoFile = createImageFile(); } catch (IOException ignored) { }
                } else {
                    ActivityCompat.requestPermissions(MainActivity.this, new String[]{Manifest.permission.CAMERA}, PERMISSION_REQ_CODE);
                }
                if (photoFile != null) {
                    Uri photoURI = FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".fileprovider", photoFile);
                    takePicture.putExtra(MediaStore.EXTRA_OUTPUT, photoURI);
                    takePicture.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                }
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("*/*");
                pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);

                Intent chooser = new Intent(Intent.ACTION_CHOOSER);
                chooser.putExtra(Intent.EXTRA_INTENT, pick);
                chooser.putExtra(Intent.EXTRA_TITLE, "Enviar anexo para o Agente");
                chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, photoFile != null ? new Intent[]{takePicture} : new Intent[0]);
                try {
                    startActivityForResult(chooser, FILECHOOSER_RESULTCODE);
                } catch (Exception e) {
                    uploadMessage = null;
                    return false;
                }
                return true;
            }
        });

        // Download de arquivos por link normal (http/https)
        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            if (url.startsWith("blob:") || url.startsWith("data:")) return; // tratados pelo BLOB_JS
            try {
                DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                r.setMimeType(mimeType);
                r.addRequestHeader("cookie", CookieManager.getInstance().getCookie(url));
                r.addRequestHeader("User-Agent", userAgent);
                String filename = URLUtil.guessFileName(url, contentDisposition, mimeType);
                r.setTitle(filename);
                r.setDescription("Baixando arquivo da Central...");
                r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) {
                    dm.enqueue(r);
                    Toast.makeText(this, "Baixando: " + filename, Toast.LENGTH_SHORT).show();
                }
            } catch (Exception e) {
                Toast.makeText(this, "Não consegui baixar: " + e.getMessage(), Toast.LENGTH_LONG).show();
            }
        });
    }

    /** Intercepta cliques em links de download "blob:"/"data:" e entrega o arquivo ao app; corrige a altura da tela. */
    private static final String BLOB_JS =
            "(function(){if(window.__cdaBlob)return;window.__cdaBlob=1;" +
            "var st=document.createElement('style');st.textContent='html,body{height:100%!important}.app{height:100%!important}';" +
            "(document.head||document.documentElement).appendChild(st);" +
            "document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;" +
            "if(!a)return;var h=a.href||'';if(!(h.indexOf('blob:')===0||h.indexOf('data:')===0))return;" +
            "e.preventDefault();e.stopPropagation();var name=a.getAttribute('download')||'arquivo';" +
            "fetch(h).then(function(r){return r.blob();}).then(function(b){var fr=new FileReader();" +
            "fr.onloadend=function(){CentralApp.saveFile(name,b.type||'application/octet-stream',String(fr.result).split(',')[1]||'');};" +
            "fr.readAsDataURL(b);}).catch(function(err){CentralApp.toast('Não consegui baixar o arquivo.');});},true);})();";


    private static String esc(String t) {
        return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    private String errorPage(String url) {
        return "<!doctype html><html><head><meta name=viewport content='width=device-width,initial-scale=1'><style>"
                + "body{margin:0;background:#0F1915;color:#EAF5EF;font-family:sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center}"
                + ".c{max-width:420px;padding:28px;text-align:center}.t{font-size:22px;font-weight:700;margin:12px 0 8px}"
                + ".m{color:#9BB5A8;font-size:15px;line-height:1.45}.u{color:#6F8C7E;font-size:13px;margin-top:10px;word-break:break-all}"
                + "button{display:block;width:100%;margin-top:14px;padding:14px;border-radius:12px;font-size:16px;font-weight:700;border:1px solid #24382F}"
                + ".p{background:#3DDC97;color:#06281A;border:0}.s{background:#16241E;color:#EAF5EF}</style></head><body><div class=c>"
                + "<div style='font-size:42px'>📡</div><div class=t>Não consegui abrir a Central</div>"
                + "<div class=m>Confira a internet do celular e se o computador da Central está ligado e com a Central aberta.</div>"
                + "<div class=u>" + esc(url) + "</div>"
                + "<button class=p onclick='CentralApp.retry()'>Tentar de novo</button>"
                + "<button class=s onclick='CentralApp.changeLink()'>Trocar link</button></div></body></html>";
    }

    private class Bridge {
        @JavascriptInterface
        public void retry() {
            runOnUiThread(() -> { String u = lastFailedUrl != null ? lastFailedUrl : prefs().getString(KEY_URL, ""); if (!u.isEmpty()) webView.loadUrl(u); });
        }

        @JavascriptInterface
        public void changeLink() {
            runOnUiThread(() -> showEntry());
        }

        @JavascriptInterface
        public void saveFile(String name, String mime, String base64) {
            try {
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    v.put(MediaStore.Downloads.MIME_TYPE, mime);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) throw new IOException("sem acesso a Downloads");
                    try (OutputStream os = getContentResolver().openOutputStream(uri)) { os.write(bytes); }
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    dir.mkdirs();
                    try (FileOutputStream os = new FileOutputStream(new File(dir, safe))) { os.write(bytes); }
                }
                toast("Salvo em Downloads: " + safe);
            } catch (Exception e) {
                toast("Não consegui salvar o arquivo: " + e.getMessage());
            }
        }

        @JavascriptInterface
        public void toast(String msg) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show());
        }
    }

    private File createImageFile() throws IOException {
        String ts = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.getDefault()).format(new Date());
        File dir = getExternalFilesDir(Environment.DIRECTORY_PICTURES);
        File image = File.createTempFile("FOTO_" + ts + "_", ".jpg", dir);
        cameraPhotoPath = Uri.fromFile(image).toString();
        return image;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILECHOOSER_RESULTCODE) {
            if (uploadMessage == null) return;
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK) {
                if (data != null && data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    results = new Uri[n];
                    for (int i = 0; i < n; i++) results[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data != null && data.getData() != null) {
                    results = new Uri[]{data.getData()};
                } else if (cameraPhotoPath != null) {
                    results = new Uri[]{Uri.parse(cameraPhotoPath)};
                }
            }
            uploadMessage.onReceiveValue(results);
            uploadMessage = null;
        } else {
            super.onActivityResult(requestCode, resultCode, data);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent != null && intent.getData() != null && isValid(intent.getData().toString())) connect(intent.getData().toString());
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    public void onBackPressed() {
        if (entryView.getVisibility() == View.VISIBLE) {
            if (!prefs().getString(KEY_URL, "").isEmpty()) { showWeb(); return; }
            super.onBackPressed();
            return;
        }
        String cur = webView.getUrl();
        if (webView.canGoBack() && cur != null && !cur.startsWith("about:")) {
            webView.goBack();
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle(getString(R.string.app_name))
                .setItems(new CharSequence[]{"Trocar link da Central", "Sair do app", "Continuar aqui"}, (d, which) -> {
                    if (which == 0) showEntry();
                    else if (which == 1) finish();
                })
                .show();
    }
}
