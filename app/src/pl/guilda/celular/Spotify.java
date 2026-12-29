package pl.guilda.celular;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.graphics.Bitmap;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.provider.Settings;
import android.util.Base64;
import android.view.KeyEvent;
import android.webkit.JavascriptInterface;
import java.io.ByteArrayOutputStream;
import org.json.JSONObject;

/** Controle do Spotify do proprio aparelho. Nada sai do celular. */
class Spotify {
    private static final String PACOTE = "com.spotify.music";
    private final Activity tela;
    private String faixa = "", capa = "";

    Spotify(Activity tela) { this.tela = tela; }

    private boolean liberado() {
        String lista = Settings.Secure.getString(tela.getContentResolver(), "enabled_notification_listeners");
        return lista != null && lista.contains(tela.getPackageName() + "/");
    }

    private MediaController sessao() {
        if (!liberado()) return null;
        MediaSessionManager m = (MediaSessionManager) tela.getSystemService(Activity.MEDIA_SESSION_SERVICE);
        for (MediaController c : m.getActiveSessions(new ComponentName(tela, Escuta.class)))
            if (PACOTE.equals(c.getPackageName())) return c;
        return null;
    }

    private AudioManager audio() { return (AudioManager) tela.getSystemService(Activity.AUDIO_SERVICE); }

    @JavascriptInterface public synchronized String musica() {
        try {
            JSONObject j = new JSONObject().put("liberado", liberado()).put("tocando", audio().isMusicActive());
            MediaController c = sessao();
            if (c == null) return j.toString();
            PlaybackState s = c.getPlaybackState();
            boolean toca = s != null && s.getState() == PlaybackState.STATE_PLAYING;
            j.put("tocando", toca).put("volume", Math.round(100f * audio().getStreamVolume(AudioManager.STREAM_MUSIC) / audio().getStreamMaxVolume(AudioManager.STREAM_MUSIC)));
            if (s != null) {
                long pos = s.getPosition() + (toca ? (long) ((android.os.SystemClock.elapsedRealtime() - s.getLastPositionUpdateTime()) * s.getPlaybackSpeed()) : 0);
                j.put("busca", (s.getActions() & PlaybackState.ACTION_SEEK_TO) != 0).put("pos", Math.max(0, pos) / 1000).put("volta", (s.getActions() & PlaybackState.ACTION_SKIP_TO_PREVIOUS) != 0);
            }
            MediaMetadata d = c.getMetadata();
            if (d == null) return j.toString();
            String titulo = d.getString(MediaMetadata.METADATA_KEY_TITLE), artista = d.getString(MediaMetadata.METADATA_KEY_ARTIST);
            Bitmap b = d.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
            if (b == null) b = d.getBitmap(MediaMetadata.METADATA_KEY_ART);
            if (!(titulo + artista).equals(faixa) || capa.isEmpty()) {
                faixa = titulo + artista;
                capa = "";
                if (b != null) {
                    ByteArrayOutputStream o = new ByteArrayOutputStream();
                    Bitmap.createScaledBitmap(b, 256, 256, true).compress(Bitmap.CompressFormat.JPEG, 80, o);
                    capa = "data:image/jpeg;base64," + Base64.encodeToString(o.toByteArray(), Base64.NO_WRAP);
                }
            }
            return j.put("dura", d.getLong(MediaMetadata.METADATA_KEY_DURATION) / 1000).put("titulo", titulo).put("artista", artista).put("capa", capa).toString();
        } catch (Exception e) { return "{}"; }
    }

    @JavascriptInterface public void ir(int segundos) {
        MediaController c = sessao();
        PlaybackState s = c == null ? null : c.getPlaybackState();
        if (s != null && (s.getActions() & PlaybackState.ACTION_SEEK_TO) != 0) c.getTransportControls().seekTo(segundos * 1000L);
    }

    @JavascriptInterface public void volume(int cento) {
        AudioManager a = audio();
        a.setStreamVolume(AudioManager.STREAM_MUSIC, Math.round(cento * a.getStreamMaxVolume(AudioManager.STREAM_MUSIC) / 100f), 0);
    }

    @JavascriptInterface public void tecla(String qual) {
        int k = "proxima".equals(qual) ? KeyEvent.KEYCODE_MEDIA_NEXT
              : "anterior".equals(qual) ? KeyEvent.KEYCODE_MEDIA_PREVIOUS : KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE;
        MediaController c = sessao();
        for (int acao : new int[] { KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP }) {
            if (c != null) c.dispatchMediaButtonEvent(new KeyEvent(acao, k));
            else tela.sendOrderedBroadcast(new Intent(Intent.ACTION_MEDIA_BUTTON).setPackage(PACOTE)
                    .addFlags(Intent.FLAG_RECEIVER_FOREGROUND).putExtra(Intent.EXTRA_KEY_EVENT, new KeyEvent(acao, k)), null);
        }
    }

    @JavascriptInterface public void abrir() {
        Intent i = tela.getPackageManager().getLaunchIntentForPackage(PACOTE);
        if (i != null) tela.startActivity(i);
    }

    // Abre a tela do Android onde o dono decide se libera o nome da musica.
    @JavascriptInterface public void liberar() { tela.startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); }
}
