# Sanem Studio

Oyun videoları için tarayıcıda çalışan video düzenleyici. Kurulum ve derleme gerektirmez; dosyalar bilgisayardan çıkmaz.

## Özellikler

- Kırpma, bölme, sıralama, hız, kadraj kırpma, renk ayarı
- Yazı, görsel ve video katmanları; giriş, çıkış ve sürekli animasyonlar
- Animasyon modu: yazı, şekil ve görsellerle saydam animasyon, hazır şablonlar, videoya tek klip olarak ekleme, saydam PNG dizisi ya da MP4 çıktısı
- 34 gömülü yazı tipi (11'i piksel); lisansları `fonts/LICENSE.txt` içinde
- Resim katmanları: hareketi koruyarak resim değiştirme, arka plan silme, kontur, gölge
- Müziğe tepki: katmanlar, ses çubukları ve kamera müziğin vuruşlarını izler
- Harf harf ya da kelime kelime yazı animasyonu, konfeti ve kıvılcım efektleri
- Hareket noktaları (anahtar kareler): katmanların konum, boyut, açı, opaklık ve rengini zamanla değiştirme
- Klipler arasında 12 animasyonlu geçiş
- Çok kanallı ses: düzey, yavaş giriş/çıkış, bas/tiz, hız, sesi videodan ayırma
- 16:9, 9:16, 1:1, 4:5 ve 21:9 kadraj
- 1440p 60 fps'e kadar dışa aktarma
- Otomatik kayıt, birden çok proje, geri alma ve çevrimdışı çalışma
- Projeyi videolarıyla birlikte `.sanem` dosyası olarak kaydetme ve geri açma

## Yayınlama (GitHub Pages)

Depoda **Settings → Pages → Deploy from a branch → main / (root)** seç.

## Yerelde çalıştırma

Windows'ta `baslat.bat` dosyasına çift tıkla (Node.js gerekir). `index.html` doğrudan açılınca çalışmaz.

## Notlar

- Chrome veya Edge önerilir. Diğer tarayıcılarda çıktı MP4 yerine WebM olabilir.
- Dışa aktarma kareleri tek tek işler, kare hızı sabittir. Tarayıcı bunu desteklemezse gerçek zamanlı kayda geçer; o durumda sekme önde kalmalıdır.
- Yeni bir JS veya CSS dosyası eklersen `sw.js` içindeki `SHELL` listesine de ekle.
