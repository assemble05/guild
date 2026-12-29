# Monta o APK so com as ferramentas do Android SDK (sem Gradle).
# Defina GUILDA_SENHA antes de rodar: e a senha da sua chave de assinatura, criada na primeira vez.
export GUILDA_SENHA="${GUILDA_SENHA:?defina GUILDA_SENHA}"
set -e
cd "$(dirname "$0")"
S="$LOCALAPPDATA/Android/Sdk"; B="$S/build-tools/35.0.0"; J="$(cygpath -w "$S/platforms/android-35/android.jar")"
rm -rf out; mkdir -p out/classes out/dex
"$B/aapt2.exe" compile --dir res -o out/res.zip
"$B/aapt2.exe" link -I "$J" --manifest AndroidManifest.xml -o out/base.apk out/res.zip
javac -nowarn --release 11 -classpath "$J" -d out/classes src/pl/guilda/celular/*.java
"$B/d8.bat" --min-api 24 --lib "$J" --output out/dex $(find out/classes -name '*.class')
(cd out/dex && jar uf ../base.apk classes.dex)
"$B/zipalign.exe" -f 4 out/base.apk out/alinhado.apk
[ -f chave.jks ] || keytool -genkeypair -keystore chave.jks -storepass "$GUILDA_SENHA" -keypass "$GUILDA_SENHA" -alias g -keyalg RSA -keysize 2048 -validity 9000 -dname CN=Guilda
"$B/apksigner.bat" sign --ks chave.jks --ks-pass env:GUILDA_SENHA --out Guild.apk out/alinhado.apk
rm -rf out
ls -l Guild.apk
