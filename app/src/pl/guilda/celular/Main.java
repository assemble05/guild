package pl.guilda.celular;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.Toast;
import java.util.ArrayList;
import org.json.JSONObject;

/** Janela da Guild: mostra o servidor do PC (pelo cabo) e usa a voz do Android. */
public class Main extends Activity {
    private static final String BASE = "http://localhost:8770/";
    private static final int FALA = 1;
    private WebView web;
    private String furo = "";

    private void desviar() { web.evaluateJavascript(furo, null); }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(0xFF1A1423);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public void falar() { runOnUiThread(Main.this::ouvir); }
            @JavascriptInterface public void baixar(boolean sim) { baixa = sim; }
            @JavascriptInterface public void apitar(String texto) { runOnUiThread(() -> avisar(texto)); }
        }, "App");
        web.addJavascriptInterface(new Spotify(this), "Spotify");
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) { desviar(); }
            // Nada fora do PC entra nesta janela.
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !r.getUrl().toString().startsWith(BASE); }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (!r.isForMainFrame()) return;
                v.loadDataWithBaseURL(null, "<body style='background:#1c1728;color:#f7f3e8;font:20px sans-serif;text-align:center;padding-top:30vh'>Sem sinal do PC.<br>Confira o Wi-Fi ou o cabo.<br><br><small>Tentando de novo...</small>", "text/html", "utf-8", null);
                v.postDelayed(() -> abrir(""), 4000);
            }
        });
        // Tela cheia; o espaco do furo da camera fica na cor do app, sem cobrir botoes.
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams p = getWindow().getAttributes();
            p.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(p);
        }
        android.widget.FrameLayout tela = new android.widget.FrameLayout(this);
        tela.setBackgroundColor(0xFF1A1423);
        tela.addView(web);
        if (android.os.Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        tela.setOnApplyWindowInsetsListener((v, in) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) v.setPadding(0, 0, 0, in.getInsets(android.view.WindowInsets.Type.ime()).bottom);
            android.view.DisplayCutout c = android.os.Build.VERSION.SDK_INT >= 28 ? in.getDisplayCutout() : null;
            // Ao girar, o furo muda de lado: manda os tres lados sempre e a tela se mede de novo.
            float d = getResources().getDisplayMetrics().density;
            furo = "(function(s){s.setProperty('--fe','" + (c == null ? 0 : c.getSafeInsetLeft() / d) + "px');s.setProperty('--fd','" + (c == null ? 0 : c.getSafeInsetRight() / d)
                + "px');s.setProperty('--fc','" + (c == null ? 0 : c.getSafeInsetTop() / d) + "px')})(document.documentElement.style);window.dispatchEvent(new Event('resize'))";
            desviar();
            return in;
        });
        setContentView(tela);
        receber(getIntent());
    }

    @Override public void onWindowFocusChanged(boolean foco) { super.onWindowFocusChanged(foco); if (foco) cheia(); }

    @Override public void onConfigurationChanged(android.content.res.Configuration c) {
        super.onConfigurationChanged(c);
        cheia();
        web.requestApplyInsets();
    }

    // Esconde as barras do Android; um deslize da borda mostra por um instante.
    private void cheia() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); receber(i); }

    // O PC abre o app com a chave (k) e, ao tocar num agente, o id dele (h).
    private void receber(Intent i) {
        String k = i.getStringExtra("k"), h = i.getStringExtra("h");
        if (k != null && k.matches("[0-9a-f]+")) prefs().edit().putString("k", k).apply();
        else if (web.getUrl() != null) return;
        abrir(h != null && h.matches("agent-[0-9a-f-]+") ? h : "");
    }

    private SharedPreferences prefs() { return getSharedPreferences("guilda", MODE_PRIVATE); }

    private void abrir(String h) {
        web.loadUrl(BASE + "?t=" + System.currentTimeMillis() + "#k=" + prefs().getString("k", "") + (h.isEmpty() ? "" : "&h=" + h));
    }

    private android.media.Ringtone toque;
    private boolean baixa = true;

    // Som de notificacao do proprio celular: segue o volume e o modo silencioso dele.
    private void avisar(String texto) {
        if (toque == null) toque = android.media.RingtoneManager.getRingtone(this,
            android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION));
        if (baixa) {
            android.media.AudioManager a = (android.media.AudioManager) getSystemService(AUDIO_SERVICE);
            a.requestAudioFocus(null, android.media.AudioManager.STREAM_NOTIFICATION, android.media.AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            web.postDelayed(() -> a.abandonAudioFocus(null), 3000);
        }
        if (toque != null) toque.play();
        Toast.makeText(this, texto, Toast.LENGTH_LONG).show();
    }

    private void ouvir() {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR");
        try { startActivityForResult(i, FALA); }
        catch (Exception e) { Toast.makeText(this, "Sem reconhecimento de voz. Use o microfone do teclado.", Toast.LENGTH_LONG).show(); }
    }

    @Override protected void onActivityResult(int pedido, int resultado, Intent dados) {
        if (pedido != FALA || resultado != RESULT_OK || dados == null) return;
        ArrayList<String> r = dados.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        if (r != null && !r.isEmpty()) web.evaluateJavascript("ditado(" + JSONObject.quote(r.get(0)) + ")", null);
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("(function(){var t=document.getElementById('topo');if(t&&!t.hidden){document.getElementById('volta').click();return 1}return 0})()",
            r -> { if (!"1".equals(r)) moveTaskToBack(true); });
    }
}
