import React from "react";
import ReactDOM from "react-dom/client";
import { Preferences } from "@capacitor/preferences";
import { Capacitor } from "@capacitor/core";
import hudhudKus from "./assets/hudhud-kus.webp";
const { useState, useEffect, useMemo, useCallback, useRef } = React;

/* ---------- dil (TR / EN) ----------
   Cihaz dili Türkçe ise Türkçe, değilse İngilizce. Veri/haber kaynakları Türkçe kalır.
   t("türkçe", "english") — yazım yerinde iki dilli metin. */
if (typeof window !== "undefined") {
  try {
    const dilTercih = window.localStorage.getItem("yakitNabzi:dilTercih");
    if (dilTercih === "tr" || dilTercih === "en") window.__YN_LANG__ = dilTercih;
  } catch (e) {}
}
const LANG_EN = (() => {
  try {
    if (typeof window !== "undefined" && window.__YN_LANG__) return window.__YN_LANG__ !== "tr";
    const l = (typeof navigator !== "undefined" && ((navigator.languages && navigator.languages[0]) || navigator.language)) || "tr";
    return !/^tr\b/i.test(l);
  } catch (e) { return false; }
})();
function dilTercihiOku() {
  try { return window.localStorage.getItem("yakitNabzi:dilTercih") || "sistem"; } catch (e) { return "sistem"; }
}
function dilTercihiAyarla(id) {
  try {
    if (id === "sistem") window.localStorage.removeItem("yakitNabzi:dilTercih");
    else window.localStorage.setItem("yakitNabzi:dilTercih", id);
  } catch (e) {}
  if (typeof window !== "undefined") window.location.reload();
}
const LOC = LANG_EN ? "en-US" : "tr-TR";
const t = (tr, en) => (LANG_EN ? en : tr);
// Arama: Türkçe modda eskisi gibi; İngilizce modda ı/ç/ğ/ö/ş/ü harfleri ASCII karşılığıyla eşleşir
const aramaNorm = (s) => {
  const x = String(s).toLocaleLowerCase("tr-TR");
  return LANG_EN ? x.replace(/[ıçğöşü]/g, (c) => ({ "ı": "i", "ç": "c", "ğ": "g", "ö": "o", "ş": "s", "ü": "u" })[c]) : x;
};

/* =========================================================================
   YAKIT NABZI — Türkiye geneli akaryakıt fiyat değişim takipçisi
   3 sekme: Şehirler (il/ilçe seçimi) · Değişim (günlük takip)
   · Hakkında (indir, puan ver, gizlilik, paylaş)
   ========================================================================= */

/* ---------- kalıcı depolama katmanı ----------
   window.storage sadece Claude.ai'nin artifact önizleyicisinde bulunur.
   Bağımsız/yayınlanmış uygulamada aynı arayüzü (get/set/delete/list) veren,
   localStorage tabanlı bir karşılık koyuyoruz — böylece geri kalan kod
   (persistFavorites, persistPrefs, vb.) değişmeden çalışır.
   Not: React Native / Capacitor'a taşırken bu bloğu AsyncStorage veya
   Capacitor Preferences ile değiştirmek yeterli, çağrı yapan kodun
   hiçbirine dokunmanıza gerek yok. */
if (typeof window !== "undefined" && !window.storage) {
  // Mobilde (iOS/Android) Capacitor Preferences: iOS WebView localStorage'ı bellek
  // baskısında silebildiği için kalıcı yerel depo kullanılır. Webde localStorage.
  const NS = "yakitNabzi:";
  const native = Capacitor.isNativePlatform();
  const k = (key, shared) => NS + (shared ? "shared:" : "") + key;
  window.storage = {
    async get(key, shared = false) {
      if (native) {
        const { value } = await Preferences.get({ key: k(key, shared) });
        return value === null ? null : { key, value, shared: !!shared };
      }
      const raw = window.localStorage.getItem(k(key, shared));
      return raw === null ? null : { key, value: raw, shared: !!shared };
    },
    async set(key, value, shared = false) {
      if (native) await Preferences.set({ key: k(key, shared), value });
      else window.localStorage.setItem(k(key, shared), value);
      return { key, value, shared: !!shared };
    },
    async delete(key, shared = false) {
      if (native) await Preferences.remove({ key: k(key, shared) });
      else window.localStorage.removeItem(k(key, shared));
      return { key, deleted: true, shared: !!shared };
    },
    async list(prefix = "", shared = false) {
      const base = k("", shared);
      let all = [];
      if (native) all = (await Preferences.keys()).keys;
      else for (let i = 0; i < window.localStorage.length; i++) all.push(window.localStorage.key(i));
      const keys = all.filter((x) => x && x.startsWith(base + prefix)).map((x) => x.slice(base.length));
      return { keys, prefix, shared: !!shared };
    },
  };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}
function fmtTL(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return n.toLocaleString(LOC, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function fmtDelta(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return t("veri yok", "no data");
  const v = Math.abs(round2(n));
  if (v < 0.02) return t("sabit", "flat");
  return (n > 0 ? "+" : "−") + v.toLocaleString(LOC, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* ---------- "Sonraki Değişim" tarih biçimlendirme ---------- */
// beklenti.tarih "YYYY-MM-DD" formatında geliyor (scripts/fetch-haberler.js).
function fmtBeklentiTarihKisa(isoTarih) {
  if (!isoTarih) return "";
  const [y, m, d] = isoTarih.split("-").map(Number);
  if (LANG_EN) return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return String(d).padStart(2, "0") + "." + String(m).padStart(2, "0") + "." + y;
}

/* ---------- il / ilçe iskeleti (örnek kapsama alanı) ---------- */
const ILCE_MAP = {
  "Ankara": ["Merkez", "Çankaya", "Keçiören", "Yenimahalle", "Mamak", "Etimesgut", "Sincan", "Altındağ", "Pursaklar", "Gölbaşı", "Polatlı", "Beypazarı", "Çubuk", "Elmadağ", "Kazan", "Akyurt", "Kalecik", "Şereflikoçhisar", "Nallıhan", "Ayaş", "Haymana", "Kızılcahamam", "Bala", "Güdül", "Evren", "Çamlıdere"],
  "İstanbul": ["Merkez", "Adalar", "Arnavutköy", "Ataşehir", "Avcılar", "Bağcılar", "Bahçelievler", "Bakırköy", "Başakşehir", "Bayrampaşa", "Beşiktaş", "Beykoz", "Beylikdüzü", "Beyoğlu", "Büyükçekmece", "Çatalca", "Çekmeköy", "Esenler", "Esenyurt", "Eyüpsultan", "Fatih", "Gaziosmanpaşa", "Güngören", "Kadıköy", "Kağıthane", "Kartal", "Küçükçekmece", "Maltepe", "Pendik", "Sancaktepe", "Sarıyer", "Silivri", "Sultanbeyli", "Sultangazi", "Şile", "Şişli", "Tuzla", "Ümraniye", "Üsküdar", "Zeytinburnu"],
  "İzmir": ["Merkez", "Konak", "Karşıyaka", "Bornova", "Buca", "Bayraklı", "Çiğli", "Gaziemir", "Balçova", "Narlıdere", "Güzelbahçe", "Karabağlar", "Bergama", "Aliağa", "Menemen", "Foça", "Dikili", "Kınık", "Kemalpaşa", "Torbalı", "Menderes", "Selçuk", "Tire", "Ödemiş", "Bayındır", "Kiraz", "Beydağ", "Urla", "Çeşme", "Karaburun", "Seferihisar"],
  "Adana": ["Merkez", "Seyhan", "Çukurova", "Yüreğir", "Sarıçam", "Aladağ", "Ceyhan", "Feke", "İmamoğlu", "Karaisalı", "Karataş", "Kozan", "Pozantı", "Saimbeyli", "Tufanbeyli", "Yumurtalık"],
  "Adıyaman": ["Merkez", "Besni", "Çelikhan", "Gerger", "Gölbaşı", "Kahta", "Samsat", "Sincik", "Tut"],
  "Afyonkarahisar": ["Merkez", "Başmakçı", "Bayat", "Bolvadin", "Çay", "Çobanlar", "Dazkırı", "Dinar", "Emirdağ", "Evciler", "Hocalar", "İhsaniye", "İscehisar", "Kızılören", "Sandıklı", "Sinanpaşa", "Sultandağı", "Şuhut"],
  "Ağrı": ["Merkez", "Diyadin", "Doğubayazıt", "Eleşkirt", "Hamur", "Patnos", "Taşlıçay", "Tutak"],
  "Amasya": ["Merkez", "Göynücek", "Gümüşhacıköy", "Hamamözü", "Merzifon", "Suluova", "Taşova"],
  "Antalya": ["Merkez", "Muratpaşa", "Kepez", "Konyaaltı", "Aksu", "Döşemealtı", "Alanya", "Elmalı", "Finike", "Gazipaşa", "Gündoğmuş", "İbradı", "Kaş", "Kemer", "Korkuteli", "Kumluca", "Manavgat", "Serik", "Demre", "Akseki"],
  "Artvin": ["Merkez", "Ardanuç", "Arhavi", "Borçka", "Hopa", "Murgul", "Şavşat", "Yusufeli", "Kemalpaşa"],
  "Aydın": ["Merkez", "Efeler", "Bozdoğan", "Buharkent", "Çine", "Didim", "Germencik", "İncirliova", "Karacasu", "Karpuzlu", "Koçarlı", "Köşk", "Kuşadası", "Kuyucak", "Nazilli", "Söke", "Sultanhisar", "Yenipazar"],
  "Balıkesir": ["Merkez", "Altıeylül", "Karesi", "Ayvalık", "Bandırma", "Bigadiç", "Burhaniye", "Dursunbey", "Edremit", "Erdek", "Gömeç", "Gönen", "Havran", "İvrindi", "Kepsut", "Manyas", "Marmara", "Savaştepe", "Sındırgı", "Susurluk", "Balya"],
  "Bilecik": ["Merkez", "Bozüyük", "Gölpazarı", "İnhisar", "Osmaneli", "Pazaryeri", "Söğüt", "Yenipazar"],
  "Bingöl": ["Merkez", "Adaklı", "Genç", "Karlıova", "Kiğı", "Solhan", "Yayladere", "Yedisu"],
  "Bitlis": ["Merkez", "Adilcevaz", "Ahlat", "Güroymak", "Hizan", "Mutki", "Tatvan"],
  "Bolu": ["Merkez", "Dörtdivan", "Gerede", "Göynük", "Kıbrıscık", "Mengen", "Mudurnu", "Seben", "Yeniçağa"],
  "Burdur": ["Merkez", "Ağlasun", "Altınyayla", "Bucak", "Çavdır", "Çeltikçi", "Gölhisar", "Karamanlı", "Kemer", "Tefenni", "Yeşilova"],
  "Bursa": ["Merkez", "Osmangazi", "Nilüfer", "Yıldırım", "Gemlik", "İnegöl", "Mudanya", "Gürsu", "Kestel", "Mustafakemalpaşa", "Karacabey", "Orhangazi", "İznik", "Orhaneli", "Keles", "Harmancık", "Büyükorhan", "Yenişehir"],
  "Çanakkale": ["Merkez", "Ayvacık", "Bayramiç", "Biga", "Bozcaada", "Çan", "Eceabat", "Ezine", "Gelibolu", "Gökçeada", "Lapseki", "Yenice"],
  "Çankırı": ["Merkez", "Atkaracalar", "Bayramören", "Çerkeş", "Eldivan", "Ilgaz", "Kızılırmak", "Korgun", "Kurşunlu", "Orta", "Şabanözü", "Yapraklı"],
  "Çorum": ["Merkez", "Alaca", "Bayat", "Boğazkale", "Dodurga", "İskilip", "Kargı", "Laçin", "Mecitözü", "Oğuzlar", "Ortaköy", "Osmancık", "Sungurlu", "Uğurludağ"],
  "Denizli": ["Merkez", "Pamukkale", "Merkezefendi", "Acıpayam", "Babadağ", "Baklan", "Bekilli", "Beyağaç", "Bozkurt", "Buldan", "Çal", "Çameli", "Çardak", "Çivril", "Güney", "Honaz", "Kale", "Sarayköy", "Serinhisar", "Tavas"],
  "Diyarbakır": ["Merkez", "Kayapınar", "Bağlar", "Yenişehir", "Sur", "Bismil", "Çermik", "Çınar", "Çüngüş", "Dicle", "Eğil", "Ergani", "Hani", "Hazro", "Kocaköy", "Kulp", "Lice", "Silvan"],
  "Edirne": ["Merkez", "Enez", "Havsa", "İpsala", "Keşan", "Lalapaşa", "Meriç", "Süloğlu", "Uzunköprü"],
  "Elazığ": ["Merkez", "Ağın", "Alacakaya", "Arıcak", "Baskil", "Karakoçan", "Keban", "Kovancılar", "Maden", "Palu", "Sivrice"],
  "Erzincan": ["Merkez", "Çayırlı", "İliç", "Kemah", "Kemaliye", "Otlukbeli", "Refahiye", "Tercan", "Üzümlü"],
  "Erzurum": ["Merkez", "Yakutiye", "Palandöken", "Aziziye", "Aşkale", "Çat", "Hınıs", "Horasan", "İspir", "Karaçoban", "Karayazı", "Köprüköy", "Narman", "Oltu", "Olur", "Pasinler", "Pazaryolu", "Şenkaya", "Tekman", "Tortum", "Uzundere"],
  "Eskişehir": ["Merkez", "Tepebaşı", "Odunpazarı", "Alpu", "Beylikova", "Çifteler", "Günyüzü", "Han", "İnönü", "Mahmudiye", "Mihalgazi", "Mihalıççık", "Sarıcakaya", "Seyitgazi", "Sivrihisar"],
  "Gaziantep": ["Merkez", "Şahinbey", "Şehitkamil", "Nizip", "Araban", "İslahiye", "Karkamış", "Nurdağı", "Oğuzeli", "Yavuzeli"],
  "Giresun": ["Merkez", "Alucra", "Bulancak", "Çamoluk", "Çanakçı", "Dereli", "Doğankent", "Espiye", "Eynesil", "Görele", "Güce", "Keşap", "Piraziz", "Şebinkarahisar", "Tirebolu", "Yağlıdere"],
  "Gümüşhane": ["Merkez", "Kelkit", "Köse", "Kürtün", "Şiran", "Torul"],
  "Hakkari": ["Merkez", "Çukurca", "Şemdinli", "Yüksekova"],
  "Hatay": ["Merkez", "Antakya", "Defne", "Arsuz", "Altınözü", "Belen", "Dörtyol", "Erzin", "Hassa", "İskenderun", "Kırıkhan", "Kumlu", "Payas", "Reyhanlı", "Samandağ", "Yayladağı"],
  "Isparta": ["Merkez", "Aksu", "Atabey", "Eğirdir", "Gelendost", "Gönen", "Keçiborlu", "Senirkent", "Sütçüler", "Şarkikaraağaç", "Uluborlu", "Yalvaç", "Yenişarbademli"],
  "Mersin": ["Merkez", "Akdeniz", "Mezitli", "Toroslar", "Yenişehir", "Anamur", "Aydıncık", "Bozyazı", "Çamlıyayla", "Erdemli", "Gülnar", "Mut", "Silifke", "Tarsus"],
  "Kars": ["Merkez", "Akyaka", "Arpaçay", "Digor", "Kağızman", "Sarıkamış", "Selim", "Susuz"],
  "Kastamonu": ["Merkez", "Abana", "Ağlı", "Araç", "Azdavay", "Bozkurt", "Cide", "Çatalzeytin", "Daday", "Devrekani", "Doğanyurt", "Hanönü", "İhsangazi", "İnebolu", "Küre", "Pınarbaşı", "Seydiler", "Şenpazar", "Taşköprü", "Tosya"],
  "Kayseri": ["Merkez", "Melikgazi", "Kocasinan", "Talas", "Develi", "Bünyan", "Felahiye", "Hacılar", "İncesu", "Özvatan", "Pınarbaşı", "Sarıoğlan", "Sarız", "Tomarza", "Yahyalı", "Yeşilhisar", "Akkışla"],
  "Kırklareli": ["Merkez", "Babaeski", "Demirköy", "Kofçaz", "Lüleburgaz", "Pehlivanköy", "Pınarhisar", "Vize"],
  "Kırşehir": ["Merkez", "Akçakent", "Akpınar", "Boztepe", "Çiçekdağı", "Kaman", "Mucur"],
  "Kocaeli": ["Merkez", "İzmit", "Gebze", "Darıca", "Gölcük", "Körfez", "Derince", "Kartepe", "Çayırova", "Başiskele", "Karamürsel", "Kandıra", "Dilovası"],
  "Konya": ["Merkez", "Selçuklu", "Meram", "Karatay", "Ahırlı", "Akören", "Akşehir", "Altınekin", "Beyşehir", "Bozkır", "Cihanbeyli", "Çeltik", "Çumra", "Derbent", "Derebucak", "Doğanhisar", "Emirgazi", "Ereğli", "Güneysınır", "Hadim", "Halkapınar", "Hüyük", "Ilgın", "Kadınhanı", "Karapınar", "Kulu", "Sarayönü", "Seydişehir", "Taşkent", "Tuzlukçu", "Yalıhüyük", "Yunak"],
  "Kütahya": ["Merkez", "Altıntaş", "Aslanapa", "Çavdarhisar", "Domaniç", "Dumlupınar", "Emet", "Gediz", "Hisarcık", "Pazarlar", "Simav", "Şaphane", "Tavşanlı"],
  "Malatya": ["Merkez", "Battalgazi", "Yeşilyurt", "Akçadağ", "Arapgir", "Arguvan", "Darende", "Doğanşehir", "Doğanyol", "Hekimhan", "Kale", "Kuluncak", "Pütürge", "Yazıhan"],
  "Manisa": ["Merkez", "Şehzadeler", "Yunusemre", "Akhisar", "Alaşehir", "Demirci", "Gölmarmara", "Gördes", "Kırkağaç", "Köprübaşı", "Kula", "Salihli", "Sarıgöl", "Saruhanlı", "Selendi", "Soma", "Turgutlu", "Ahmetli"],
  "Kahramanmaraş": ["Merkez", "Onikişubat", "Dulkadiroğlu", "Afşin", "Andırın", "Çağlayancerit", "Ekinözü", "Elbistan", "Göksun", "Nurhak", "Pazarcık", "Türkoğlu"],
  "Mardin": ["Merkez", "Artuklu", "Dargeçit", "Derik", "Kızıltepe", "Mazıdağı", "Midyat", "Nusaybin", "Ömerli", "Savur", "Yeşilli"],
  "Muğla": ["Merkez", "Menteşe", "Bodrum", "Fethiye", "Marmaris", "Milas", "Datça", "Dalaman", "Kavaklıdere", "Köyceğiz", "Ortaca", "Seydikemer", "Ula", "Yatağan"],
  "Muş": ["Merkez", "Bulanık", "Hasköy", "Korkut", "Malazgirt", "Varto"],
  "Nevşehir": ["Merkez", "Acıgöl", "Avanos", "Derinkuyu", "Gülşehir", "Hacıbektaş", "Kozaklı", "Ürgüp"],
  "Niğde": ["Merkez", "Altunhisar", "Bor", "Çamardı", "Çiftlik", "Ulukışla"],
  "Ordu": ["Merkez", "Altınordu", "Akkuş", "Aybastı", "Çamaş", "Çatalpınar", "Çaybaşı", "Fatsa", "Gölköy", "Gülyalı", "Gürgentepe", "İkizce", "Kabadüz", "Kabataş", "Korgan", "Kumru", "Mesudiye", "Perşembe", "Ulubey", "Ünye"],
  "Rize": ["Merkez", "Ardeşen", "Çamlıhemşin", "Çayeli", "Derepazarı", "Fındıklı", "Güneysu", "Hemşin", "İkizdere", "İyidere", "Kalkandere", "Pazar"],
  "Sakarya": ["Merkez", "Adapazarı", "Akyazı", "Arifiye", "Erenler", "Ferizli", "Geyve", "Hendek", "Karapürçek", "Karasu", "Kaynarca", "Kocaali", "Pamukova", "Sapanca", "Serdivan", "Söğütlü", "Taraklı"],
  "Samsun": ["Merkez", "İlkadım", "Atakum", "Canik", "Bafra", "Alaçam", "Asarcık", "Ayvacık", "Çarşamba", "Havza", "Kavak", "Ladik", "Ondokuzmayıs", "Salıpazarı", "Tekkeköy", "Terme", "Vezirköprü", "Yakakent"],
  "Siirt": ["Merkez", "Baykan", "Eruh", "Kurtalan", "Pervari", "Şirvan", "Tillo"],
  "Sinop": ["Merkez", "Ayancık", "Boyabat", "Dikmen", "Duraran", "Erfelek", "Gerze", "Saraydüzü", "Türkeli"],
  "Sivas": ["Merkez", "Akıncılar", "Altınyayla", "Divriği", "Doğanşar", "Gemerek", "Gölova", "Gürün", "Hafik", "İmranlı", "Kangal", "Koyulhisar", "Suşehri", "Şarkışla", "Ulaş", "Yıldızeli", "Zara"],
  "Tekirdağ": ["Merkez", "Süleymanpaşa", "Çerkezköy", "Çorlu", "Ergene", "Hayrabolu", "Kapaklı", "Malkara", "Marmaraereğlisi", "Muratlı", "Saray", "Şarköy"],
  "Tokat": ["Merkez", "Almus", "Artova", "Başçiftlik", "Erbaa", "Niksar", "Pazar", "Reşadiye", "Sulusaray", "Turhal", "Yeşilyurt", "Zile"],
  "Trabzon": ["Merkez", "Ortahisar", "Akçaabat", "Yomra", "Araklı", "Arsin", "Beşikdüzü", "Çarşıbaşı", "Çaykara", "Dernekpazarı", "Düzköy", "Hayrat", "Köprübaşı", "Maçka", "Of", "Sürmene", "Şalpazarı", "Tonya", "Vakfıkebir"],
  "Tunceli": ["Merkez", "Çemişgezek", "Hozat", "Mazgirt", "Nazımiye", "Ovacık", "Pertek", "Pülümür"],
  "Şanlıurfa": ["Merkez", "Eyyübiye", "Haliliye", "Karaköprü", "Akçakale", "Birecik", "Bozova", "Ceylanpınar", "Halfeti", "Harran", "Hilvan", "Siverek", "Suruç", "Viranşehir"],
  "Uşak": ["Merkez", "Banaz", "Eşme", "Karahallı", "Sivaslı", "Ulubey"],
  "Van": ["Merkez", "İpekyolu", "Edremit", "Erciş", "Muradiye", "Tuşba", "Bahçesaray", "Başkale", "Çaldıran", "Çatak", "Gevaş", "Gürpınar", "Özalp", "Saray"],
  "Yozgat": ["Merkez", "Akdağmadeni", "Aydıncık", "Boğazlıyan", "Çandır", "Çayıralan", "Çekerek", "Kadışehri", "Saraykent", "Sarıkaya", "Sorgun", "Şefaatli", "Yenifakılı", "Yerköy"],
  "Zonguldak": ["Merkez", "Alaplı", "Çaycuma", "Devrek", "Gökçebey", "Kilimli", "Kozlu", "Ereğli"],
  "Aksaray": ["Merkez", "Ağaçören", "Eskil", "Gülağaç", "Güzelyurt", "Ortaköy", "Sarıyahşi", "Sultanhanı"],
  "Bayburt": ["Merkez", "Aydıntepe", "Demirözü"],
  "Karaman": ["Merkez", "Ayrancı", "Başyayla", "Ermenek", "Kazımkarabekir", "Sarıveliler"],
  "Kırıkkale": ["Merkez", "Bahşılı", "Balışeyh", "Çelebi", "Delice", "Karakeçili", "Keskin", "Sulakyurt", "Yahşihan"],
  "Batman": ["Merkez", "Beşiri", "Gercüş", "Hasankeyf", "Kozluk", "Sason"],
  "Şırnak": ["Merkez", "Beytüşşebap", "Cizre", "Güçlükonak", "İdil", "Silopi", "Uludere"],
  "Bartın": ["Merkez", "Amasra", "Kurucaşile", "Ulus"],
  "Ardahan": ["Merkez", "Çıldır", "Damal", "Göle", "Hanak", "Posof"],
  "Iğdır": ["Merkez", "Aralık", "Karakoyunlu", "Tuzluca"],
  "Yalova": ["Merkez", "Altınova", "Armutlu", "Çınarcık", "Çiftlikköy", "Termal"],
  "Karabük": ["Merkez", "Eflani", "Eskipazar", "Ovacık", "Safranbolu", "Yenice"],
  "Kilis": ["Merkez", "Elbeyli", "Musabeyli", "Polateli"],
  "Osmaniye": ["Merkez", "Bahçe", "Düziçi", "Hasanbeyli", "Kadirli", "Sumbas", "Toprakkale"],
  "Düzce": ["Merkez", "Akçakoca", "Cumayeri", "Çilimli", "Gölyaka", "Gümüşova", "Kaynaşlı", "Yığılca"],
};
const ILLER = Object.keys(ILCE_MAP);

/* ---------- canlı veri katmanı (statik JSON) ----------
   Fiyatlar artık istemcide üretilmiyor. Siz (veya veriyi besleyen script'iniz)
   günde bir kez "fiyatlar.json" adlı bir dosya yayınlıyorsunuz; uygulama da
   açılışta bunu tek bir fetch ile çekiyor. Veritabanı, SQL, API anahtarı
   gerekmiyor.

   EN BASİT BARINDIRMA: bir GitHub deposuna fiyatlar.json dosyasını koyup
   "raw.githubusercontent.com" linkini kullanmak — her push'ta otomatik
   güncellenir, ücretsizdir, HTTPS'dir (Store gereksinimi). Dosyayı
   düzenli güncellemek istediğinizde deponuza yeni bir commit atmanız yeterli.
   Alternatif: aynı dosyayı Vercel'de statik olarak barındırmak da olur.

   Beklenen JSON biçimi:
   {
     "guncelleme": "2026-08-29T00:15:00+03:00",
     "ilceler": [
       { "il": "Ankara", "ilce": "Çankaya",
         "benzin": { "today": 75.26, "yesterday": 75.23, "history": [73.9,74.1,...,75.26] },
         "motorin": { "today": 78.53, "yesterday": 83.83, "history": [...] },
         "lpg": { "today": 33.89, "yesterday": 33.89, "history": [...] } },
       ...
     ]
   }
   "history" alanı opsiyoneldir; verilmezse sadece dün/bugün ile 2 noktalı
   bir çizgi gösterilir. */
// Veriyi indirir; başarılıysa cihaza kaydeder, internet yoksa son kaydedileni döndürür
async function veriGetir(url, anahtar, taze) {
  try {
    // taze: elle yenilemede CDN önbelleğini de atlamak için benzersiz sorgu eklenir
    const res = await fetch(taze ? url + "?_=" + Date.now() : url, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    try { window.localStorage.setItem("yakitNabzi:onbellek:" + anahtar, JSON.stringify(data)); } catch (e) { /* kota doluysa önbelleksiz devam */ }
    return { data, cevrimdisi: false };
  } catch (hata) {
    try {
      const ham = window.localStorage.getItem("yakitNabzi:onbellek:" + anahtar);
      if (ham) return { data: JSON.parse(ham), cevrimdisi: true };
    } catch (e) { /* önbellek okunamadı */ }
    throw hata;
  }
}

// Uzaktan anahtarlar (GitHub'daki ayarlar.json): bir kaynak şikâyet ederse güncelleme beklemeden kapatılır
const AYAR_JSON_URL = "https://cahitkucukofficial.github.io/yakit-nabzi/ayarlar.json";
const VARSAYILAN_AYARLAR = { haberlerAcik: true, beklentiAcik: true };
// Haber sekmesi AÇIK (başlık + özet + kaynak + tarih + "Habere git"). Çıkarılmış kaynaklar: CNNTURK, NTV, MILLIYET (YASAKLI_KAYNAKLAR).
// Bir yayıncı şikâyet ederse uygulama güncellemesi beklemeden ayarlar.json içindeki "kapaliKaynaklar": ["KOD"] ile
// o kaynak hem listeden hem tahmin kartından çıkarılır (yalnızca KAPATMA yapılabilir, yeni özellik açılamaz).
const HABERLER_OZELLIGI = true;
const BEKLENTI_OZELLIGI = true; // "Sonraki Değişim": yalnızca olgusal tahmin + kaynak bağlantısı

const FIYAT_JSON_URL = "https://cahitkucukofficial.github.io/yakit-nabzi/fiyatlar.json";
// Brent petrol + dolar kuru bağlamı (Değişim sekmesi, "Sonraki Değişim" altı). EPDK/haber
// işinden tamamen bağımsız, ayrı bir statik JSON (bkz. scripts/fetch-piyasa.js); yoksa/okunamazsa
// panel sessizce gizlenir, başka hiçbir şeyi etkilemez.
const PIYASA_JSON_URL = "https://cahitkucukofficial.github.io/yakit-nabzi/piyasa.json";
// Onceki kapanisa gore artis/azalis yonu — "yukari" (zam rengi) / "asagi" (indirim rengi) / null (degisim yok ya da veri eksik)
function trendYonu(simdi, onceki) {
  if (typeof simdi !== "number" || typeof onceki !== "number" || onceki === 0) return null;
  const fark = (simdi - onceki) / onceki;
  if (Math.abs(fark) < 0.0005) return null; // binde 0,5'in altı "değişim yok" sayılır
  return fark > 0 ? "yukari" : "asagi";
}
// 7 gün önceki değere göre yüzde değişim ("+%3,2" / "-%1,8" gösterimi için); veri yoksa null
function yuzdeDegisim(simdi, yediGunOnce) {
  if (typeof simdi !== "number" || typeof yediGunOnce !== "number" || yediGunOnce === 0) return null;
  return ((simdi - yediGunOnce) / yediGunOnce) * 100;
}
function fmtYuzde(y) {
  if (y == null) return null;
  const isaret = y > 0 ? "+" : y < 0 ? "−" : "";
  return isaret + Math.abs(y).toLocaleString("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%";
}
// Play Store'un istediği barındırılan (hosted) gizlilik politikası sayfası — tek doğru
// kaynak burası; uygulama içinde ayrıca bir gizlilik metni TUTULMUYOR ki iki metin
// birbirinden sapıp Play Store incelemesinde tutarsızlık sorunu çıkarmasın.
const DESTEK_EPOSTA = "destek@hudhudapps.com";
// Mağaza sayfaları (yayın sonrası doldurulacak):
//   iOS:     "https://apps.apple.com/app/idXXXXXXXXXX"
//   Android: "https://play.google.com/store/apps/details?id=PAKET_KIMLIGI"
const STORE_URL_IOS = "";
const STORE_URL_ANDROID = "";
const GIZLILIK_URL = "https://www.hudhudapps.com/#gizlilik";

function normalizeFuel(f) {
  const veriVar = typeof f.today === "number" && typeof f.yesterday === "number";
  const history = f.history && f.history.length ? f.history.filter((v) => typeof v === "number") : [f.yesterday, f.today].filter((v) => typeof v === "number");
  return {
    today: f.today,
    yesterday: f.yesterday,
    delta: veriVar ? round2(f.today - f.yesterday) : null,
    history: history.length ? history : [0],
  };
}

async function fetchFiyatlar(taze) {
  const { data, cevrimdisi } = await veriGetir(FIYAT_JSON_URL, "fiyatlar", taze);
  return {
    cevrimdisi,
    guncelleme: data.guncelleme || null,
    // "Ulusal Nabız" artık ayrı bir üçüncü parti API'den değil, aynı statik
    // JSON'ın içindeki "ulusal" alanından geliyor (EPDK'nin resmi günlük
    // bültenine dayanıyor — bkz. scripts/fetch-epdk-fiyat.js).
    ulusal: data.ulusal
      ? { benzin: data.ulusal.benzin, motorin: data.ulusal.motorin, lpg: data.ulusal.lpg }
      : null,
    districts: (data.ilceler || []).map((d) => ({
      id: d.il + "|" + d.ilce,
      il: d.il,
      ilce: d.ilce,
      kaynak: d.kaynak || null,
      benzin: normalizeFuel(d.benzin),
      motorin: normalizeFuel(d.motorin),
      lpg: normalizeFuel(d.lpg),
    })),
  };
}

/* ---------- haberler ----------
   fiyatlar.json ile aynı desen: statik bir JSON dosyası, günde birkaç kez
   GitHub Actions tarafından BİRDEN FAZLA RSS kaynağından süzülüp
   birleştiriliyor (bkz. scripts/fetch-haberler.js). Her habere hangi
   ajanstan geldiğini belirten bir "kaynak" alanı ekleniyor, böylece
   uygulama kaynağa göre etiket/filtre gösterebiliyor.

   Beklenen JSON biçimi:
   {
     "guncelleme": "2026-09-01T00:12:00+03:00",
     "kaynaklar": ["AA", "İHA", "DHA"],
     "haberler": [
       { "baslik": "...", "ozet": "...", "link": "https://...",
         "tarih": "2026-08-31T21:40:00+03:00", "kaynak": "AA" },
       ...
     ]
   } */
const HABER_JSON_URL = "https://cahitkucukofficial.github.io/yakit-nabzi/haberler.json";

function beklentiKaynakFiltre(b, kapali) {
  if (!b || !kapali.length) return b;
  const sonuc = { ...b };
  if (b.gundem) {
    const g = {};
    for (const k of Object.keys(b.gundem)) { const v = b.gundem[k]; if (v && !kapali.includes(v.kaynak)) g[k] = v; }
    sonuc.gundem = g;
  }
  for (const urun of Object.keys(b)) {
    if (urun === "gundem") continue;
    const v = b[urun];
    if (!v || !v.expected || !Array.isArray(v.kaynaklar)) continue;
    const kalan = v.kaynaklar.filter((k) => !kapali.includes(k.kaynak));
    if (kalan.length === 0) { sonuc[urun] = { expected: false }; continue; }
    const ilkKapali = kapali.includes(v.kaynak);
    sonuc[urun] = { ...v, kaynaklar: kalan, dogrulayanKaynakSayisi: kalan.length,
      kaynak: ilkKapali ? kalan[0].kaynak : v.kaynak, kaynakLink: ilkKapali ? kalan[0].kaynakLink : v.kaynakLink };
  }
  return sonuc;
}

async function fetchHaberler(taze) {
  const { data } = await veriGetir(HABER_JSON_URL, "haberler", taze);
  const haberler = (!HABERLER_OZELLIGI ? [] : (data.haberler || [])).filter((h) => !YASAKLI_KAYNAKLAR.includes(h.kaynak)).map((h, i) => ({
    id: h.link || String(i),
    baslik: h.baslik,
    ozet: h.ozet,
    link: h.link,
    tarih: h.tarih,
    kaynak: h.kaynak || null,
  }));
  const kaynaklar = data.kaynaklar && data.kaynaklar.length
    ? data.kaynaklar.filter((k) => !YASAKLI_KAYNAKLAR.includes(k))
    : Array.from(new Set(haberler.map((h) => h.kaynak).filter(Boolean)));
  // "gundem": tutar/tarih çıkarılamasa bile haberlerde zam/indirim gündemde olan ürünler (beklenti içine gömülür; kart bunu okur)
  const beklentiTam = data.beklenti || data.gundem ? { ...(data.beklenti || {}), gundem: data.gundem || null } : null;
  return { guncelleme: data.guncelleme || null, haberler, kaynaklar, beklenti: beklentiTam };
}

/* "Ulusal Nabız" widget'ı — artık ayrı bir fetch yok, fetchFiyatlar()'ın
   döndürdüğü "ulusal" alanından besleniyor (bkz. yukarısı). */

const FUEL_META = {
  motorin: { label: t("Motorin", "Diesel"), color: "var(--motorin)" },
  benzin: { label: t("Benzin", "Gasoline"), color: "var(--benzin)" },
  lpg: { label: t("LPG - Otogaz", "LPG - Autogas"), color: "var(--lpg)" },
};

/* ---------- seçmeli temalar ----------
   Her tema, .app-root üzerinde tanımlı CSS değişkenlerini eleyle
   üzerine yazar (inline style, harici stylesheet'ten önceliklidir). */
const THEMES = {
  ios: {
    name: "iOS Native",
    swatch: ["#1C1C1E", "#FF9500", "#0A84FF"],
    vars: {
      "--sayfa": "#EEEEF3", "--dis": "#EEEEF3", "--panel": "#FFFFFF", "--panel-2": "color-mix(in srgb, var(--aksan) 5%, #F2F2F7)", "--panel-3": "color-mix(in srgb, var(--aksan) 9%, #E5E5EA)",
      "--kenar": "color-mix(in srgb, var(--aksan) 8%, #E1E1E6)", "--aksan": "#1C1C1E",
      "--motorin": "#1C1C1E", "--benzin": "#FF9500", "--lpg": "#0A84FF", "--zam": "#FF3B30", "--indirim": "#34C759",
      "--bilgi": "#5E5CE6", "--notr": "#8E8E93", "--metin": "#1C1C1E", "--metin-soluk": "#8A8A8E", "--metin-silik": "#B0B0B5",
      "--vurgu-panel": "#1C1C1E", "--vurgu-panel-alt": "#33383D", "--vurgu-panel-metin": "#F2F2F7", "--vurgu-panel-metin-soluk": "#9AA0A6",
      "--font-display": "'Space Grotesk',sans-serif", "--font-body": "'Manrope',sans-serif",
      "--font-mono": "'JetBrains Mono',monospace", "--font-poster": "'Anton',sans-serif",
      "--radius-card": "10px", "--radius-ctrl": "8px", "--card-border": "none", "--tabbar-bg": "rgba(250,250,252,0.92)",
    },
    dark: {
      "--sayfa": "#000000", "--panel": "#1C1C1E", "--panel-2": "color-mix(in srgb, var(--aksan) 6%, #2C2C2E)", "--panel-3": "color-mix(in srgb, var(--aksan) 8%, #3A3A3C)",
      "--kenar": "#38383A", "--motorin": "#F2F2F7", "--benzin": "#FF9F0A", "--lpg": "#0A84FF", "--zam": "#FF453A", "--indirim": "#30D158",
      "--bilgi": "#7D7AFF", "--notr": "#8E8E93", "--metin": "#F2F2F7", "--metin-soluk": "#98989F", "--metin-silik": "#636366",
      "--vurgu-panel": "#2C2C2E", "--vurgu-panel-alt": "#3A3A3C", "--vurgu-panel-metin": "#F2F2F7", "--vurgu-panel-metin-soluk": "#9A9AA0",
      "--tabbar-bg": "rgba(22,22,24,0.92)", "--dis": "#000000",
    },
  },
  win2000: {
    name: t("Windows 2000", "Windows 2000"),
    swatch: ["#0A246A", "#D4D0C8", "#3A6EA5"],
    vars: {
      "--sayfa": "#9DBDE0", "--dis": "#9DBDE0", "--panel": "#D4D0C8", "--panel-2": "#C3BFB6", "--panel-3": "#B4B0A7",
      "--kenar": "#808080", "--aksan": "#0A246A",
      "--motorin": "#0A246A", "--benzin": "#A64F00", "--lpg": "#007070", "--zam": "#CC0000", "--indirim": "#007000",
      "--bilgi": "#0A246A", "--notr": "#6E6E6E", "--metin": "#000000", "--metin-soluk": "#3E3E3E", "--metin-silik": "#808080",
      "--vurgu-panel": "#0A246A", "--vurgu-panel-alt": "#1B5CC4", "--vurgu-panel-metin": "#FFFFFF", "--vurgu-panel-metin-soluk": "#D4D0C8",
      "--font-display": "Tahoma,Verdana,'Segoe UI',sans-serif", "--font-body": "Tahoma,Verdana,'Segoe UI',sans-serif",
      "--font-mono": "'Courier New',monospace", "--font-poster": "Tahoma,Verdana,sans-serif",
      "--radius-card": "6px", "--radius-ctrl": "5px", "--card-border": "1px solid #8C887F", "--tabbar-bg": "#D4D0C8",
    },
    dark: {
      "--sayfa": "#0B2238", "--panel": "#3B3B3B", "--panel-2": "#303030", "--panel-3": "#262626",
      "--kenar": "#5A5A5A", "--motorin": "#9CC4FF", "--benzin": "#FFB347", "--lpg": "#4FD1C5", "--zam": "#FF6B6B", "--indirim": "#5BD18A",
      "--bilgi": "#9CC4FF", "--notr": "#A0A0A0", "--metin": "#F0F0F0", "--metin-soluk": "#B8B8B8", "--metin-silik": "#7A7A7A",
      "--vurgu-panel": "#0A246A", "--vurgu-panel-alt": "#1B5CC4", "--vurgu-panel-metin": "#FFFFFF", "--vurgu-panel-metin-soluk": "#C8C8C8",
      "--card-border": "1px solid #6A6A6A", "--tabbar-bg": "#3B3B3B", "--dis": "#06131F",
    },
  },
  defter: {
    name: t("Defter / Ajanda", "Notebook / Planner"),
    swatch: ["#3A3226", "#B5673A", "#E3DAC6"],
    vars: {
      "--sayfa": "#F4EFE4", "--dis": "#F4EFE4", "--panel": "#FDFBF6", "--panel-2": "#EDE6D6", "--panel-3": "#E3DAC6",
      "--kenar": "#E3DAC6", "--aksan": "#B5673A",
      "--motorin": "#3A3226", "--benzin": "#B5673A", "--lpg": "#5B7A8C", "--zam": "#A3271C", "--indirim": "#4C8C6B",
      "--bilgi": "#8B7CF6", "--notr": "#9A8F78", "--metin": "#2E2A22", "--metin-soluk": "#8A7F68", "--metin-silik": "#B7AC94",
      "--vurgu-panel": "#3A3226", "--vurgu-panel-alt": "#4F4436", "--vurgu-panel-metin": "#FDF6E8", "--vurgu-panel-metin-soluk": "#C9BBA0",
      "--font-display": "'DM Serif Display',serif", "--font-body": "'Manrope',sans-serif",
      "--font-mono": "'JetBrains Mono',monospace", "--font-poster": "'DM Serif Display',serif",
      "--radius-card": "10px", "--radius-ctrl": "8px", "--card-border": "1px solid #E3DAC6", "--tabbar-bg": "rgba(244,239,228,0.94)",
    },
    dark: {
      "--sayfa": "#1F1B15", "--panel": "#2A251D", "--panel-2": "#342E24", "--panel-3": "#40382B",
      "--kenar": "#4A4232", "--motorin": "#E8DCC2", "--benzin": "#DE905C", "--lpg": "#80A4B7", "--zam": "#E5604F", "--indirim": "#6FB48D",
      "--bilgi": "#A59AF8", "--notr": "#A89C82", "--metin": "#F1E9D8", "--metin-soluk": "#A89C82", "--metin-silik": "#6F664F",
      "--vurgu-panel": "#40382B", "--vurgu-panel-alt": "#51473A", "--vurgu-panel-metin": "#FDF6E8", "--vurgu-panel-metin-soluk": "#C9BBA0",
      "--card-border": "1px solid #4A4232", "--tabbar-bg": "rgba(31,27,21,0.94)",
      "--dis": "#16130E",
    },
  },
  retro: {
    name: t("Pompa Retro", "Pump Retro"),
    swatch: ["#3D2A17", "#E08B22", "#2E6E6E"],
    vars: {
      "--sayfa": "#F4E9D2", "--dis": "#F4E9D2", "--panel": "#FFFAEE", "--panel-2": "#F3E5C4", "--panel-3": "#EAD7A8",
      "--kenar": "#DCC799", "--aksan": "#B5432A",
      "--motorin": "#3D2A17", "--benzin": "#E08B22", "--lpg": "#2E6E6E", "--zam": "#B5432A", "--indirim": "#2E7D52",
      "--bilgi": "#8B5E3C", "--notr": "#8a6640", "--metin": "#3D2A17", "--metin-soluk": "#8a6640", "--metin-silik": "#B79A6E",
      "--vurgu-panel": "#5A3212", "--vurgu-panel-alt": "#6E4420", "--vurgu-panel-metin": "#FFF3DD", "--vurgu-panel-metin-soluk": "#D9B98A",
      "--font-display": "'Fraunces',serif", "--font-body": "'Manrope',sans-serif",
      "--font-mono": "'JetBrains Mono',monospace", "--font-poster": "'Fraunces',serif",
      "--radius-card": "12px", "--radius-ctrl": "8px", "--card-border": "1px solid color-mix(in srgb, color-mix(in srgb, var(--aksan) 35%, #6B4220) 45%, transparent)", "--tabbar-bg": "rgba(244,233,210,0.94)",
    },
    dark: {
      "--sayfa": "#2A1E12", "--panel": "#3A2A19", "--panel-2": "#46341F", "--panel-3": "#56402A",
      "--kenar": "#6A5133", "--motorin": "#F3DFB8", "--benzin": "#F0A23A", "--lpg": "#4FA8A8", "--zam": "#EA6B4C", "--indirim": "#5BB585",
      "--bilgi": "#C9A074", "--notr": "#B39469", "--metin": "#F7E8CB", "--metin-soluk": "#C2A77D", "--metin-silik": "#8A7350",
      "--vurgu-panel": "#6E4420", "--vurgu-panel-alt": "#80522B", "--vurgu-panel-metin": "#FFF3DD", "--vurgu-panel-metin-soluk": "#E0C294",
      "--card-border": "1px solid color-mix(in srgb, color-mix(in srgb, var(--aksan) 40%, #8A6335) 45%, transparent)", "--tabbar-bg": "rgba(42,30,18,0.94)", "--dis": "#1D140A",
    },
  },
  pastel: {
    name: t("Sade Pastel / Cam", "Soft Pastel / Glass"),
    swatch: ["#6B6390", "#E8956B", "#6BA9C9"],
    vars: {
      "--sayfa": "color-mix(in srgb, var(--aksan) 9%, #F8F4FB)", "--dis": "#F3EEFB", "--panel": "rgba(255,255,255,0.66)", "--panel-2": "color-mix(in srgb, var(--aksan) 7%, rgba(255,255,255,0.5))", "--panel-3": "rgba(255,255,255,0.82)",
      "--kenar": "color-mix(in srgb, var(--aksan) 14%, rgba(255,255,255,0.7))", "--aksan": "#8F7FBF",
      "--motorin": "#6B6390", "--benzin": "#E8956B", "--lpg": "#6BA9C9", "--zam": "#E8748A", "--indirim": "#7BC4A4",
      "--bilgi": "#8F7FBF", "--notr": "#A79CC0", "--metin": "#3A3550", "--metin-soluk": "#8B84A6", "--metin-silik": "#C3BEDA",
      "--vurgu-panel": "#4A4266", "--vurgu-panel-alt": "#5C5480", "--vurgu-panel-metin": "#F3EEFB", "--vurgu-panel-metin-soluk": "#B7AED6",
      "--font-display": "'Sora',sans-serif", "--font-body": "'Manrope',sans-serif",
      "--font-mono": "'JetBrains Mono',monospace", "--font-poster": "'Sora',sans-serif",
      "--radius-card": "12px", "--radius-ctrl": "10px", "--card-border": "1px solid rgba(255,255,255,0.7)", "--tabbar-bg": "rgba(255,255,255,0.55)",
    },
    dark: {
      "--sayfa": "color-mix(in srgb, var(--aksan) 14%, #181626)", "--panel": "rgba(255,255,255,0.08)", "--panel-2": "rgba(255,255,255,0.05)", "--panel-3": "rgba(255,255,255,0.13)",
      "--kenar": "rgba(255,255,255,0.13)", "--motorin": "#CFC8F2", "--benzin": "#F2A783", "--lpg": "#7FBAD9", "--zam": "#F28DA3", "--indirim": "#8AD4B2",
      "--bilgi": "#AEA1DE", "--notr": "#8E86AD", "--metin": "#ECE8FA", "--metin-soluk": "#A29BC2", "--metin-silik": "#6B6590",
      "--vurgu-panel": "#3A3459", "--vurgu-panel-alt": "#4A4370", "--vurgu-panel-metin": "#F3EEFB", "--vurgu-panel-metin-soluk": "#B7AED6",
      "--card-border": "1px solid rgba(255,255,255,0.13)", "--tabbar-bg": "rgba(36,32,58,0.62)", "--dis": "#110F1C",
    },
  },
  saha: {
    name: t("Saha / Parke", "Pitch / Parquet"),
    swatch: ["#0F1D3D", "#7E8C76", "#F2C230"],
    vars: {
      "--sayfa": "#DCD3B8", "--dis": "#DCD3B8", "--panel": "#F3ECD9", "--panel-2": "#DACD9F", "--panel-3": "#CBBB8C",
      "--kenar": "#BBAA78", "--aksan": "#F2C230",
      "--motorin": "#0F1D3D", "--benzin": "#C08A34", "--lpg": "#5C7A67", "--zam": "#8C3B2E", "--indirim": "#2F7A4F",
      "--bilgi": "#3E5C76", "--notr": "#8F8570", "--metin": "#0F1D3D", "--metin-soluk": "#5B5340", "--metin-silik": "#B7AC94",
      "--vurgu-panel": "#0F1D3D", "--vurgu-panel-alt": "#1C2F55", "--vurgu-panel-metin": "#F8F1DD", "--vurgu-panel-metin-soluk": "#B9C2D9",
      "--font-display": "'Fraunces',serif", "--font-body": "'Manrope',sans-serif",
      "--font-mono": "'JetBrains Mono',monospace", "--font-poster": "'Oswald',sans-serif",
      "--radius-card": "8px", "--radius-ctrl": "6px", "--card-border": "1px solid rgba(15,29,61,0.16)", "--tabbar-bg": "rgba(220,211,184,0.94)",
      "--bg-pattern": "linear-gradient(135deg, rgba(126,140,118,0.30) 0%, rgba(126,140,118,0.30) 50%, rgba(196,178,138,0.30) 50%, rgba(196,178,138,0.30) 100%)",
      "--bg-pattern-size": "auto",
    },
    dark: {
      "--sayfa": "#101827", "--panel": "#18233A", "--panel-2": "#1F2D4A", "--panel-3": "#293B5E",
      "--kenar": "#34476B", "--motorin": "#DCE4F5", "--benzin": "#E0A64A", "--lpg": "#7DA38C", "--zam": "#E8745F", "--indirim": "#4FB57F",
      "--bilgi": "#86A9C9", "--notr": "#8B93A8", "--metin": "#EEF1F8", "--metin-soluk": "#9AA5BF", "--metin-silik": "#5E6A87",
      "--vurgu-panel": "#0B1430", "--vurgu-panel-alt": "#16264A", "--vurgu-panel-metin": "#F8F1DD", "--vurgu-panel-metin-soluk": "#B9C2D9",
      "--card-border": "1px solid rgba(255,255,255,0.10)", "--tabbar-bg": "rgba(16,24,39,0.94)",
      "--bg-pattern": "linear-gradient(135deg, rgba(60,80,110,0.16) 0%, rgba(60,80,110,0.16) 50%, rgba(30,45,75,0.16) 50%, rgba(30,45,75,0.16) 100%)", "--dis": "#0A101C",
    },
  },
};
const THEME_ORDER = ["win2000", "ios", "defter", "retro", "pastel", "saha"];

/* ---------- renk uyumu paletleri (demo) ----------
   Her palet; bir ana temanın (defter / retro / pastel) yazı tipi, köşe ve doku ayarlarını
   korur, yalnızca renkleri değiştirir. [ad, zemin, kart, başlık, yazı, vurgu, motorin, benzin, lpg] */
const PALETLER = {
  pastel: [
    ["Lavanta Sisi", "#EEEAF6", "#F8F6FC", "#4B3F8F", "#2B2740", "#5B4FC4", "#2F3A6B", "#D9903A", "#3E8F86"],
    ["Nane Buzu", "#E8F3EE", "#F5FBF8", "#1F6B58", "#1E3A33", "#2E8B72", "#24475A", "#CC8A3C", "#3F7F6A"],
    ["Gök Mavisi", "#E8F0F8", "#F6FAFD", "#245A8F", "#1D3347", "#3478B5", "#1F3B66", "#D8923B", "#2F8C8C"],
    ["Şeftali Cam", "#FBEEE8", "#FFF8F5", "#B3533A", "#43302A", "#D0694A", "#3B3F63", "#D68A2E", "#4E8E7A"],
    ["Pembe Sis", "#F8EAF0", "#FDF6F9", "#A33F6B", "#432837", "#C2557F", "#3A3A66", "#D4903A", "#4A8A80"],
    ["Limon Kreması", "#F6F3DF", "#FDFBF0", "#7A6A12", "#3A3618", "#A08F1E", "#2F4A5E", "#C77F22", "#4F8A5B"],
    ["Sis Grisi", "#EDEEF1", "#F8F9FB", "#3F4A66", "#262B38", "#55638A", "#2B3550", "#C98B3E", "#3F8A7E"],
    ["Okyanus Camı", "#E3F2F3", "#F3FAFA", "#16707A", "#173B40", "#2490A0", "#1F3F66", "#D08C3A", "#2E8F78"],
    ["Orkide", "#F1E9F5", "#FAF5FC", "#7B3F94", "#37283F", "#9553B0", "#33336B", "#D1893C", "#3F8C85"],
    ["Adaçayı", "#EAF0E6", "#F7FAF4", "#4A6B2F", "#2A3524", "#648C42", "#2E4A52", "#C98530", "#3C8A6A"],
    ["Zeytin Dalı", "#EFEFDC", "#FAFAEE", "#5A5F1E", "#2F3118", "#76802A", "#2C4A4F", "#C27E1E", "#3A8466"],
    ["Çam Sisi", "#E6ECE9", "#F4F8F6", "#2C4F44", "#1F2E29", "#3D7A66", "#26435A", "#C9852A", "#2F8A74"],
  ],
  retro: [
    ["Pompa Klasik", "#F5E8CC", "#FDF6E3", "#7A2E1F", "#3B2A1C", "#C0542A", "#25455C", "#D98E1F", "#2F7A5E"],
    ["Benzin Turuncusu", "#F7E6D0", "#FFF7EA", "#B34712", "#40281A", "#E2661E", "#1F3F5A", "#E0921C", "#2E7C6A"],
    ["Garaj Yeşili", "#E6E8CF", "#F8F8E8", "#2F5D3A", "#2B3322", "#3F7A4B", "#28405A", "#D69220", "#2F7F6F"],
    ["Neon Akşam", "#F3E3D6", "#FFF6EE", "#B8315A", "#3E2430", "#D9436D", "#2A3560", "#E5A020", "#2C8C86"],
    ["Deniz Feneri", "#E3EAE4", "#F6FAF5", "#1E4F6B", "#1F333E", "#2C6E91", "#1B3552", "#DD9A25", "#2D8472"],
    ["Tuğla Atölye", "#EBD9CB", "#F9EFE5", "#8F3A22", "#3C281E", "#B24B2B", "#2B3B52", "#D18C27", "#3F7B60"],
    ["Turkuaz Tabela", "#DDEDE8", "#F2FAF7", "#136B62", "#1B3A36", "#1C8C80", "#223B5E", "#DE9322", "#2F8A73"],
    ["Sarı Şerit", "#F6EBB8", "#FFF9DA", "#6B5200", "#3A3112", "#C8970A", "#2A3A55", "#C8760F", "#3C7B54"],
    ["Mor Gece Pompası", "#E8E0EC", "#F8F3FA", "#5A2F78", "#2F2438", "#7B43A0", "#2A2F66", "#DC8F22", "#2E8479"],
    ["Kırmızı Depo", "#F2DDD6", "#FDF1EC", "#A12A24", "#412522", "#C93A2E", "#26364F", "#D88C22", "#3A7C5C"],
  ],
};
const PALET_ONEK = { pastel: "Pastel", defter: "Defter", retro: "Retro" };
(function paletleriEkle() {
  for (const taban of ["retro", "pastel"]) {
    const T0 = THEMES[taban];
    PALETLER[taban].forEach((pl, i) => {
      const [ad, bg, kart, baslik, yazi, vurgu, mot, ben, lpg] = pl;
      const key = taban + "_" + (i + 1);
      const mix = (a, pa, b) => `color-mix(in srgb, ${a} ${pa}%, ${b})`;
      const cam = taban === "pastel";
      const vars = {
        ...T0.vars,
        "--sayfa": bg, "--dis": bg, "--panel": cam ? mix(kart, 72, "transparent") : kart,
        "--panel-2": mix(kart, 50, bg), "--panel-3": mix(bg, 86, baslik),
        "--kenar": mix(bg, 82, baslik), "--aksan": vurgu,
        "--motorin": mot, "--benzin": mix(ben, 76, "#000000"), "--lpg": lpg, "--bilgi": vurgu,
        "--zam": "#B8302F", "--indirim": "#1F7A4A",
        "--notr": mix(yazi, 45, bg), "--metin": yazi, "--metin-soluk": mix(yazi, 84, bg), "--metin-silik": mix(yazi, 46, bg),
        "--vurgu-panel": mix(baslik, 72, "#000000"), "--vurgu-panel-alt": baslik,
        "--vurgu-panel-metin": mix(kart, 100, "#fff"), "--vurgu-panel-metin-soluk": mix(kart, 80, baslik),
        "--tabbar-bg": mix(bg, 92, "transparent"),
      };
      if (taban === "defter") { vars["--card-border"] = "1px solid " + mix(bg, 80, baslik); vars["--bg-pattern"] = `radial-gradient(${mix(bg, 84, baslik)} 1px, transparent 1px)`; }
      if (taban === "pastel") vars["--card-border"] = "1px solid " + mix("#ffffff", 70, bg);
      const dk = {
        ...T0.dark,
        "--sayfa": mix(bg, 12, "#121212"), "--dis": mix(bg, 8, "#0a0a0a"),
        "--kenar": mix(bg, 16, "#2a2a2a"),
        "--motorin": mix(mot, 22, "#ffffff"), "--benzin": mix(ben, 80, "#ffffff"), "--lpg": mix(lpg, 76, "#ffffff"),
        "--metin": mix(bg, 88, "#ffffff"), "--metin-soluk": mix(bg, 55, "#a0a0a0"), "--metin-silik": mix(bg, 30, "#707070"),
        "--vurgu-panel": mix(baslik, 40, "#1a1a1a"), "--vurgu-panel-alt": mix(baslik, 55, "#1a1a1a"),
        "--vurgu-panel-metin": "#F7F4EE", "--vurgu-panel-metin-soluk": mix(bg, 60, "#9a9a9a"),
        "--tabbar-bg": mix(bg, 10, "rgba(18,18,18,0.94)"),
      };
      if (!cam) { dk["--panel"] = mix(bg, 16, "#1f1f1f"); dk["--panel-2"] = mix(bg, 20, "#262626"); dk["--panel-3"] = mix(bg, 24, "#2f2f2f"); }
      if (taban === "defter") { dk["--card-border"] = "1px solid " + mix(bg, 16, "#2a2a2a"); dk["--bg-pattern"] = `radial-gradient(${mix(bg, 14, "#262626")} 1px, transparent 1px)`; }
      THEMES[key] = { name: `${PALET_ONEK[taban]} · ${ad}`, swatch: [baslik, ben, lpg], vars, dark: dk };
      THEME_ORDER.push(key);
    });
  }
})();

/* "Ajanda" teması için seçilebilir vurgu rengi — gerçek Defter uygulamasının
   Stil menüsündeki 5 seçeneğe birebir karşılık gelir. */
const ACCENTS = {
  terrakota: { name: t("Terrakota", "Terracotta"), hex: "#B5673A" },
  altin: { name: t("Altın", "Gold"), hex: "#B08C2E" },
  turkuaz: { name: t("Turkuaz", "Turquoise"), hex: "#2E7C7C" },
  gul: { name: t("Gül", "Rose"), hex: "#9C4A57" },
  adacayi: { name: t("Adaçayı", "Sage"), hex: "#4C8C6B" },
  mercan: { name: t("Mercan", "Coral"), hex: "#E8643C" },
  civit: { name: t("Çivit", "Indigo"), hex: "#1A1A9C" },
  mavi: { name: t("Mavi", "Blue"), hex: "#3B7DE0" },
  mor: { name: t("Mor", "Purple"), hex: "#7E5FA8" },
};
const ACCENT_ORDER = ["terrakota", "altin", "turkuaz", "gul", "adacayi", "mercan", "civit", "mavi", "mor"];

// Serbest palet: 8 renk ailesi × 5 ton + 8 gri = 48 hücre (vurgu rengi olarak okunaklı tonlar)
function hslHex(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const x = (v) => Math.round(v * 255).toString(16).padStart(2, "0");
  return ("#" + x(f(0)) + x(f(8)) + x(f(4))).toUpperCase();
}
const SERBEST_PALET = (() => {
  const tonlar = [30, 38, 46, 54, 62];
  const liste = [];
  tonlar.forEach((l) => [0, 24, 45, 125, 175, 210, 270, 325].forEach((h) => liste.push(hslHex(h, 62, l))));
  [14, 22, 30, 38, 46, 54, 62, 70].forEach((l) => liste.push(hslHex(215, 8, l)));
  return liste;
})();
const HEX_GECERLI = /^#[0-9a-f]{6}$/i;
function accentHex(accent, ozel) {
  if (accent === "ozel" && HEX_GECERLI.test(ozel || "")) return ozel;
  return (ACCENTS[accent] || ACCENTS.terrakota).hex;
}
const FUEL_ORDER = ["motorin", "benzin", "lpg"];


/* ---------- ikonlar (SF Symbols benzeri, çizgi ikonlar) ---------- */
const Icon = {
  palette: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.7-.9 1.2-1.9-.3-.6-.1-1.3.5-1.6.4-.2.8-.2 1.2 0 1.7.8 3.6-.5 3.6-2.4C18.5 10.8 15.6 3 12 3z" />
      <circle cx="7.5" cy="10.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="7.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="16" cy="10.5" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  ),
  pump: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M4 21V6a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v15" />
      <path d="M4 21h9" />
      <path d="M15 8h1.5L19 10v6a1.5 1.5 0 0 0 3 0V9.5L19.5 6" />
      <path d="M7 6v4h4V6" />
    </svg>
  ),
  trend: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M4 16l5-5 4 4 7-8" />
      <path d="M14 7h6v6" />
    </svg>
  ),
  star: (p) => (
    <svg viewBox="0 0 24 24" width="20" height="20" fill={p.filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" {...p}>
      <path d="M12 3.5l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.2 6.1-.7z" />
    </svg>
  ),
  bell: (p) => (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M6 9a6 6 0 0 1 12 0c0 4 1.5 5.5 1.5 5.5H4.5S6 13 6 9z" />
      <path d="M9.5 17a2.5 2.5 0 0 0 5 0" />
    </svg>
  ),
  info: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6" />
      <circle cx="12" cy="7.5" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  ),
  clock: (p) => (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </svg>
  ),
  chevronUpCircle: (p) => (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 13.5L12 10l3.5 3.5" />
    </svg>
  ),
  chevronDownCircle: (p) => (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 10.5L12 14l3.5-3.5" />
    </svg>
  ),
  chevronRight: (p) => (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M9 5l7 7-7 7" />
    </svg>
  ),
  chevronDown: (p) => (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  ),
  back: (p) => (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M15 5l-7 7 7 7" />
    </svg>
  ),
  search: (p) => (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" {...p}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20 20l-4.3-4.3" />
    </svg>
  ),
  refresh: (p) => (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" />
    </svg>
  ),
  check: (p) => (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M5 12l5 5 9-10" />
    </svg>
  ),
  download: (p) => (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M12 4v11" />
      <path d="M7.5 11L12 15.5 16.5 11" />
      <path d="M5 19h14" />
    </svg>
  ),
  share: (p) => (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M12 15V4" />
      <path d="M7.5 8L12 3.5 16.5 8" />
      <path d="M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6" />
    </svg>
  ),
  lock: (p) => (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  ),
  send: (p) => (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M12 19V6" />
      <path d="M6 12l6-6 6 6" />
    </svg>
  ),
  close: (p) => (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" {...p}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  ),
  news: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H16v14.5A1.5 1.5 0 0 1 14.5 20H5.5A1.5 1.5 0 0 1 4 18.5v-13Z" />
      <path d="M16 8h2.5A1.5 1.5 0 0 1 20 9.5v9a1.5 1.5 0 0 1-1.5 1.5H14" />
      <path d="M7 8h6M7 11.5h6M7 15h4" />
    </svg>
  ),
  globe: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <circle cx="12" cy="12" r="9" />
      <ellipse cx="12" cy="12" rx="4" ry="9" />
      <path d="M3 12h18" />
    </svg>
  ),
  textStyle: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M4.5 17L8.2 7h0.3L12 17" />
      <path d="M5.7 13.5h5.8" />
      <circle cx="16.7" cy="14.3" r="2.4" />
      <path d="M19.1 11.8v5.2" />
    </svg>
  ),
  database: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <ellipse cx="12" cy="6" rx="7" ry="2.6" />
      <path d="M5 6v12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6" />
      <path d="M5 12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6" />
    </svg>
  ),
  license: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M6 3.5h9l3 3V19a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19V3.5Z" />
      <path d="M15 3.5V7h3" />
      <circle cx="10.5" cy="13" r="2.4" />
      <path d="M9 15.2L8 20l2.5-1.3L13 20l-1-4.8" />
    </svg>
  ),
  ledger: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M12 6.5c-1.8-1.3-4.3-1.8-7-1.8v13.8c2.7 0 5.2.5 7 1.8" />
      <path d="M12 6.5c1.8-1.3 4.3-1.8 7-1.8v13.8c-2.7 0-5.2.5-7 1.8V6.5Z" />
      <path d="M7.5 8.7h2.3M7.5 11.7h2.3M14.2 8.7h2.3M14.2 11.7h2.3" />
    </svg>
  ),
  calculator: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <rect x="5" y="3.5" width="14" height="17" rx="2" />
      <path d="M7.5 7h9" />
      <circle cx="8" cy="12" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="16" cy="12" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="8" cy="15.6" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="15.6" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="16" cy="15.6" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="8" cy="19.2" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19.2" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  ),
  tree: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M12 21v-6" />
      <path d="M12 15l-4-4h2.5L7 6h2.8L12 3l2.2 3H17l-3.5 5H16z" />
    </svg>
  ),
  walletFlow: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <rect x="3.5" y="6" width="17" height="13" rx="2" />
      <path d="M3.5 9.5h17" />
      <path d="M8 14.2v-3M6.5 12.7h3" />
      <path d="M15 14.2h3M16.5 14.2l1.2-1.2M16.5 14.2l1.2 1.2" />
    </svg>
  ),
  speech: (p) => (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M4 5.5h16v10H9l-4 3.5v-3.5H4z" />
      <path d="M8 9.5h8M8 12.5h5" />
    </svg>
  ),
};

/* ---------- ortak parçalar ---------- */
function DeltaTag({ delta }) {
  const veriYok = delta === null || delta === undefined || Number.isNaN(delta);
  const flat = !veriYok && Math.abs(delta) < 0.02;
  if (veriYok || flat) return null;
  const up = delta > 0;
  const cls = up ? "delta up" : "delta down";
  const arrow = up ? "▲" : "▼";
  return <span className={cls}>{arrow} {fmtDelta(delta)}</span>;
}

// Gösterilmeyen kaynaklar (yayındaki eski JSON'da kalmış olabilir)
const YASAKLI_KAYNAKLAR = ["CNNTURK", "NTV", "MILLIYET"];

// Kaynak kodu → görünen ad
const KAYNAK_ADLARI = {
  YENISAFAK: "Yeni Şafak", CUMHURIYET: "Cumhuriyet", BLOOMBERGHT: "Bloomberg HT", AA: "AA", IHA: "İHA", DHA: "DHA",
  HURRIYET: "Hürriyet", SABAH: "Sabah", HABERTURK: "Habertürk", SOZCU: "Sözcü", STAR: "Star",
  AKSAM: "Akşam", BIRGUN: "BirGün", DUVAR: "Gazete Duvar", EKONOMIM: "Ekonomim", DUNYA: "Dünya", HABER7: "Haber7", ENSONHABER: "Ensonhaber", TAKVIM: "Takvim", TRTHABER: "TRT Haber",
};

// Yürürlük tarihi bugün veya geçmişse değişim gerçekleşmiştir → beklenti mesajı gösterilmez
function istanbulBugun() {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Istanbul" });
}

// gerceklesti: fiyatlara yansıdığı (EPDK verisinde) görüldüyse true → beklenti, hangi tarih söylenmiş olursa olsun geçersiz
function aktifBeklenti(nc, gerceklesti) {
  if (!nc || !nc.expected || YASAKLI_KAYNAKLAR.includes(nc.kaynak)) return { expected: false };
  if (gerceklesti) return { expected: false };
  const bugun = istanbulBugun();
  const tumTarihler = nc.tarihAdaylari && nc.tarihAdaylari.length ? nc.tarihAdaylari : nc.tarih ? [nc.tarih] : [];
  if (!tumTarihler.length) return nc;
  // Yürürlük günü gelen/geçen tarihler artık "beklenen" değil; hepsi geçtiyse beklenti kalkar
  const kalan = tumTarihler.filter((t) => t > bugun);
  if (!kalan.length) return { expected: false };
  if (kalan.length === tumTarihler.length) return nc;
  // Bazı adaylar geldi ama fiyat değişmedi → yalnızca kalan tarih(ler) gösterilir, teyit durumu yeniden hesaplanır
  const kalanKaynaklar = (nc.kaynaklar || []).filter((k) => !k.tarih || kalan.includes(k.tarih));
  const kalanSayi = kalanKaynaklar.length || 1;
  return {
    ...nc,
    tarih: kalan.includes(nc.tarih) ? nc.tarih : kalan[0],
    tarihAdaylari: kalan,
    kaynaklar: kalanKaynaklar.length ? kalanKaynaklar : nc.kaynaklar,
    dogrulayanKaynakSayisi: kalanKaynaklar.length ? kalanSayi : nc.dogrulayanKaynakSayisi,
    tarihDurumu: kalan.length > 1 ? "belirsiz" : kalanSayi >= 2 ? "teyitli" : "tek-kaynak",
  };
}

// Beklenen fiyat değişimi EPDK verisine yansıdı mı? İlk aday tarihten bir gün önceki fiyatla bugünü karşılaştırır (ilçe medyanı).
function degisimGerceklestiMi(districts, urun, nc) {
  if (!nc || !nc.expected || !districts || !districts.length || !(nc.amount > 0)) return false;
  const tarihler = (nc.tarihAdaylari && nc.tarihAdaylari.length ? nc.tarihAdaylari : nc.tarih ? [nc.tarih] : []).slice().sort();
  if (!tarihler.length) return false;
  const gun = Math.round((Date.parse(istanbulBugun()) - Date.parse(tarihler[0])) / 864e5); // ilk aday tarihten bu yana
  const pencere = Math.min(13, Math.max(2, gun + 1)); // kaç gün geriye bakılacak (en az 2: bir gün erken gerçekleşme de yakalansın)
  const farklar = [];
  for (const d of districts) {
    const f = d[urun];
    if (!f || !f.history || f.history.length < 3 || typeof f.today !== "number") continue;
    const taban = f.history[Math.max(0, f.history.length - 1 - pencere)];
    if (typeof taban === "number") farklar.push(f.today - taban);
  }
  if (farklar.length < 5) return false;
  farklar.sort((a, b) => a - b);
  const orta = farklar.length % 2 ? farklar[(farklar.length - 1) / 2] : (farklar[farklar.length / 2 - 1] + farklar[farklar.length / 2]) / 2;
  return nc.direction === "dusus" ? orta <= -0.6 * nc.amount : orta >= 0.6 * nc.amount;
}

function NextChangeCard({ fuelKey, beklenti, gerceklesti }) {
  const [kaynakAcik, setKaynakAcik] = useState(false); // "3 kaynak" düğmesi: kaynak adlarını aç/kapat
  const meta = FUEL_META[fuelKey];
  const nc = aktifBeklenti(beklenti?.[fuelKey], gerceklesti);
  // Tutar/tarih yok ama haberlerde bu ürün için zam/indirim gündemde (yalnızca kesin beklenti yoksa ve fiyatlara yansımadıysa gösterilir)
  const gd = !nc.expected && !gerceklesti && beklenti?.gundem?.[fuelKey] && !YASAKLI_KAYNAKLAR.includes(beklenti.gundem[fuelKey].kaynak) ? beklenti.gundem[fuelKey] : null;
  const gdKelime = gd ? (gd.yon === "dusus" ? t("İndirim gündemde", "Price cut in the news") : gd.yon === "artis" ? t("Zam gündemde", "Price increase in the news") : t("İndirim / zam gündemde", "Price change in the news")) : null;
  // Doğrulayan kaynaklar (eski veride yalnızca ana kaynak olabilir)
  const kaynakListesi = (nc.kaynaklar && nc.kaynaklar.length ? nc.kaynaklar : (nc.kaynakLink ? [{ kaynak: nc.kaynak, kaynakLink: nc.kaynakLink }] : []))
    .filter((k) => !YASAKLI_KAYNAKLAR.includes(k.kaynak));
  const cokKaynak = nc.dogrulayanKaynakSayisi > 1;
  // Tarih teyidi: yalnızca en az 2 kaynak aynı tarihte birleşirse "teyitli" (eski veride alan yoksa eskisi gibi göster)
  const tarihTeyitsiz = !!nc.tarihDurumu && nc.tarihDurumu !== "teyitli";
  const tarihMetni = tarihTeyitsiz && nc.tarihAdaylari && nc.tarihAdaylari.length > 1
    ? nc.tarihAdaylari.map(fmtBeklentiTarihKisa).join(" / ")
    : fmtBeklentiTarihKisa(nc.tarih);
  const yonRenk = nc.expected ? (nc.direction === "artis" ? "#EE2D3A" : "#2A9421") : null; // zam: Türk bayrağı kırmızısı, indirim: okunaklı canlı yeşil
  const yonKelime = nc.direction === "artis" ? t("Zam", "Price increase") : t("İndirim", "Price cut");
  return (
    <div className="next-change-card">
      <div className="next-change-top">
        <span className="next-change-fuel" style={{ color: meta.color }}>{meta.label}</span>
        {nc.expected && (
          <span className="next-change-tutar" style={{ color: yonRenk }}>
            <Icon.trend className={"nc-trend-icon" + (nc.direction === "dusus" ? " flip" : "")} />
            ₺{fmtTL(nc.amount)}
          </span>
        )}
      </div>
      {nc.expected ? (
        <>
          <div className="next-change-beklenti-row" style={{ color: yonRenk }}>
            {nc.direction === "artis" ? <Icon.chevronUpCircle /> : <Icon.chevronDownCircle />}
            {t(yonKelime + " beklentisi var!", yonKelime + " expected!")}
          </div>
          <div className="next-change-date-row">
            <Icon.clock />
            {tarihTeyitsiz ? t("Tahmini " + yonKelime.toLocaleLowerCase("tr-TR") + " tarihi ", "Estimated " + yonKelime.toLowerCase() + " date: ") : t(yonKelime + " tarihi ", yonKelime + " date: ")}{tarihMetni}
            {tarihTeyitsiz && <span className="nc-teyitsiz">{nc.tarihDurumu === "tek-kaynak" ? t("tek kaynak", "single source") : t("kaynaklar ayrışıyor", "sources disagree")}</span>}
            {cokKaynak && (
              <button className={"nc-kaynak-dugme" + (kaynakAcik ? " acik" : "")} onClick={() => setKaynakAcik(!kaynakAcik)} aria-expanded={kaynakAcik}>
                {nc.dogrulayanKaynakSayisi} {t("kaynak", "sources")} <Icon.chevronDown className="nc-kaynak-ok" />
              </button>
            )}
          </div>
          {cokKaynak && kaynakAcik && (
            <div className="nc-kaynak-liste">
              {kaynakListesi.map((k) => (
                <a key={k.kaynak} className="nc-kaynak-satir" href={k.kaynakLink} target="_blank" rel="noopener noreferrer">
                  <span>{KAYNAK_ADLARI[k.kaynak] || k.kaynak}{k.tarih && <span className="nc-kaynak-tarih"> · {fmtBeklentiTarihKisa(k.tarih)}</span>}</span> <span className="nc-git">{t("Habere git", "Read article")} <Icon.chevronRight className="chev" /></span>
                </a>
              ))}
            </div>
          )}
          {!cokKaynak && nc.kaynakLink && (
            <a className="next-change-kaynak" href={nc.kaynakLink} target="_blank" rel="noopener noreferrer">
              {t("Kaynak:", "Source:")} {KAYNAK_ADLARI[nc.kaynak] || nc.kaynak || t("haber", "news")} <span className="nc-git">{t("Habere git", "Read article")} <Icon.chevronRight className="chev" /></span>
            </a>
          )}
        </>
      ) : gd ? (
        <>
          <div className="next-change-status">
            <Icon.info className="nc-info" />
            <span className="nc-gundem-baslik">{gdKelime}</span>
          </div>
          <div className="nc-gundem-alt">{t("Tutar ve tarih henüz netleşmedi.", "Amount and date not confirmed yet.")}</div>
          {gd.link && (
            <a className="next-change-kaynak" href={gd.link} target="_blank" rel="noopener noreferrer">
              {t("Kaynak:", "Source:")} {KAYNAK_ADLARI[gd.kaynak] || gd.kaynak || t("haber", "news")} <span className="nc-git">{t("Habere git", "Read article")} <Icon.chevronRight className="chev" /></span>
            </a>
          )}
        </>
      ) : (
        <div className="next-change-status">
          <Icon.info className="nc-info" />
          {t("Değişim beklenmiyor", "No change expected")}
        </div>
      )}
    </div>
  );
}

// Brent ve dolar kurunun yönüne göre otomatik tek cümlelik yorum
function piyasaYorumu(brentYon, usdTryYon) {
  if (brentYon === "yukari" && usdTryYon === "yukari") {
    return t(
      "Brent ve dolar birlikte yükseliyor — motorin/benzine zam ihtimali artıyor.",
      "Brent and the dollar are rising together — a diesel/gasoline price hike becomes more likely."
    );
  }
  if (brentYon === "asagi" && usdTryYon === "asagi") {
    return t(
      "Brent ve dolar birlikte geriliyor — indirim ihtimali artıyor.",
      "Brent and the dollar are both easing — a price cut becomes more likely."
    );
  }
  if (brentYon && usdTryYon && brentYon !== usdTryYon) {
    return t(
      "Brent ve dolar ters yönde hareket ediyor — net bir zam/indirim işareti yok.",
      "Brent and the dollar are moving in opposite directions — no clear signal either way."
    );
  }
  return t(
    "Akaryakıt fiyatları Brent petrol varil fiyatı ve dolar kuruna bağlıdır — ikisi de yükselirse motorin/benzine zam ihtimali artar.",
    "Fuel prices track the Brent crude price and the dollar exchange rate — when both rise, a diesel/gasoline price hike becomes more likely."
  );
}

function PiyasaOk({ yon }) {
  if (!yon) return null;
  const yukari = yon === "yukari";
  return (
    <span className={"piyasa-ok" + (yukari ? " zam" : " indirim")} aria-hidden="true">
      {yukari ? "▲" : "▼"}
    </span>
  );
}

function NextChangeSection({ beklenti, gerceklesti, piyasa }) {
  const [piyasaAcik, setPiyasaAcik] = useState(false);
  const herhangiBeklentiVar = beklenti && FUEL_ORDER.some((k) => aktifBeklenti(beklenti[k], gerceklesti && gerceklesti[k]).expected);
  return (
    <div className="ios-section">
      <div className="ios-section-header">{t("Sonraki Değişim", "Next Change")}</div>
      {piyasa ? (
        <button className="piyasa-bagalam" onClick={() => setPiyasaAcik((v) => !v)} aria-expanded={piyasaAcik}>
          <Icon.trend className="piyasa-ikon" />
          <span>
            {t("Brent", "Brent")} ${piyasa.brent}<PiyasaOk yon={piyasa.brentYon} /> · $/₺ {piyasa.usdTry}<PiyasaOk yon={piyasa.usdTryYon} />
          </span>
          <Icon.chevronDown className={"piyasa-chevron" + (piyasaAcik ? " acik" : "")} />
        </button>
      ) : null}
      {piyasa && piyasaAcik ? (
        <div className="piyasa-detay">
          <div>{piyasaYorumu(piyasa.brentYon, piyasa.usdTryYon)}</div>
          {(piyasa.brent7Yuzde != null || piyasa.usdTry7Yuzde != null) ? (
            <div className="piyasa-haftalik">
              {t("Son 7 günde:", "Over the last 7 days:")}{" "}
              {piyasa.brent7Yuzde != null && (
                <span className={piyasa.brent7Yuzde > 0 ? "zam" : piyasa.brent7Yuzde < 0 ? "indirim" : ""}>
                  {t("Brent ", "Brent ")}{fmtYuzde(piyasa.brent7Yuzde)}
                </span>
              )}
              {piyasa.brent7Yuzde != null && piyasa.usdTry7Yuzde != null ? " · " : ""}
              {piyasa.usdTry7Yuzde != null && (
                <span className={piyasa.usdTry7Yuzde > 0 ? "zam" : piyasa.usdTry7Yuzde < 0 ? "indirim" : ""}>
                  {t("Dolar ", "Dollar ")}{fmtYuzde(piyasa.usdTry7Yuzde)}
                </span>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="next-change-list">
        {FUEL_ORDER.map((k) => <NextChangeCard key={k} fuelKey={k} beklenti={beklenti} gerceklesti={gerceklesti && gerceklesti[k]} />)}
      </div>
      {herhangiBeklentiVar ? (
        <Uyari baslik={t("Bu bir tahmindir", "This is an estimate")}>{t("Haber kaynaklarından derlenir, EPDK'nin resmi teyidi değildir. Kesin fiyat için istasyon tabelasına bakın.", "Compiled from news sources; not officially confirmed by EPDK (Turkey's energy regulator). Check the station sign for the exact price.")}</Uyari>
      ) : null}
    </div>
  );
}

function Sparkline({ values, color }) {
  const w = 74, h = 26, pad = 2;
  const min = Math.min(...values), max = Math.max(...values);
  const range = max - min || 1;
  const pts = values
    .map((v, i) => {
      const x = pad + (i * (w - pad * 2)) / (values.length - 1);
      const y = h - pad - ((v - min) / range) * (h - pad * 2);
      return x.toFixed(1) + "," + y.toFixed(1);
    })
    .join(" ");
  return (
    <svg width={w} height={h} viewBox={"0 0 " + w + " " + h}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function FlipNumber({ text }) {
  return (
    <span className="flipnum">
      {text.split("").map((ch, i) => <span className="flipdigit" key={text + i}>{ch}</span>)}
    </span>
  );
}

function PulseWidget({ mode, onToggle, nat }) {
  return (
    <div className="pulse-widget" onClick={onToggle} role="button" aria-label={t("Bugün / dün karşılaştır", "Compare today / yesterday")}>
      <div className="pulse-top">
        <span className="pulse-title">{t("Ulusal Nabız", "National Pulse")}</span>
        <span className="pulse-mode">{mode === "today" ? t("Bugün", "Today") : t("Dün", "Yesterday")}</span>
      </div>
      <div className="pulse-row">
        {FUEL_ORDER.map((key) => {
          const meta = FUEL_META[key];
          return (
            <div className="pulse-cell" key={key}>
              <div className="pulse-fuel">{meta.label}</div>
              <div className="pulse-price">
                <FlipNumber text={typeof nat[key] === "number" ? nat[key].toFixed(2) : "—"} />
                <span className="pulse-cur">₺</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Segmented({ options, value, onChange }) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={o.value} className={"seg-btn" + (value === o.value ? " active" : "")} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function IosSwitch({ checked, onChange }) {
  return (
    <button
      className={"ios-switch" + (checked ? " on" : "")}
      onClick={(e) => { e.stopPropagation(); onChange(!checked); }}
      aria-pressed={checked}
    >
      <span className="knob" />
    </button>
  );
}

function IconBadge({ color, children }) {
  return <span className="icon-badge" style={{ background: color }}>{children}</span>;
}

function SettingsRow({ icon, color, label, onClick, trailing }) {
  return (
    <div
      className="ios-row settings-row"
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => { if (onClick && (e.key === "Enter" || e.key === " ")) onClick(); }}
    >
      <span className="settings-left">
        <IconBadge color={color}>{icon}</IconBadge>
        <span className="ios-row-title">{label}</span>
      </span>
      {trailing !== undefined ? trailing : <Icon.chevronRight className="chev" />}
    </div>
  );
}

function IosSection({ header, footer, children }) {
  return (
    <div className="ios-section">
      {header && <div className="ios-section-header">{header}</div>}
      <div className="ios-card">{children}</div>
      {footer && <div className="ios-section-footer">{footer}</div>}
    </div>
  );
}

/* ---------- şehir seçici (açılır sayfa) ---------- */
const BUYUKSEHIRLER = ["Ankara", "İstanbul", "İzmir"];

function CityPicker({ open, current, onClose, onSelect }) {
  const [query, setQuery] = useState("");
  useEffect(() => { if (open) setQuery(""); }, [open]);

  const q = aramaNorm(query);
  const filtered = ILLER.filter((n) => aramaNorm(n).includes(q));

  // Arama boşken büyükşehirler en üstte sabit kalır, ayrı bölüm oluşturur
  const pinned = query ? [] : BUYUKSEHIRLER.filter((n) => filtered.includes(n));
  const rest = filtered.filter((n) => !pinned.includes(n));
  const sorted = [...rest].sort((a, b) => a.localeCompare(b, "tr"));
  const grouped = {};
  sorted.forEach((n) => {
    const l = n[0].toLocaleUpperCase("tr-TR");
    (grouped[l] = grouped[l] || []).push(n);
  });

  return (
    <div className={"sheet-overlay" + (open ? " open" : "")} onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grabber" />
        <div className="sheet-header">{t("Şehir Seçin", "Select City")}<SheetKapat onClose={onClose} /></div>
        <div className="ios-search">
          <Icon.search />
          <input placeholder={t("Şehir ara", "Search city")} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="sheet-list">
          {pinned.length > 0 && (
            <div>
              <div className="ios-section-header sticky">{t("Büyükşehirler", "Major Cities")}</div>
              <div className="ios-card">
                {pinned.map((n) => (
                  <button key={n} className="ios-row" onClick={() => { onSelect(n); onClose(); }}>
                    <span className="ios-row-title">{n}</span>
                    {n === current && <Icon.check className="check-icon" />}
                  </button>
                ))}
              </div>
            </div>
          )}
          {Object.entries(grouped).map(([letter, names]) => (
            <div key={letter}>
              <div className="ios-section-header sticky">{letter}</div>
              <div className="ios-card">
                {names.map((il) => (
                  <button className="ios-row" key={il} onClick={() => { onSelect(il); onClose(); }}>
                    <span className="ios-row-title">{il}</span>
                    {il === current && <Icon.check className="check-icon" />}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {sorted.length === 0 && <div className="empty">{t("Eşleşen şehir yok.", "No matching city.")}</div>}
        </div>
        <SheetTamam onClose={onClose} />
      </div>
    </div>
  );
}

/* ---------- üç sütunlu ilçe kartı (Şehirler sekmesi) ---------- */
function DistrictCard({ d, favorites, toggleFav, onOpen, showIl }) {
  return (
    <IosSection
      header={
        <div className="district-header">
          <span>
            {d.ilce}{showIl && <span className="dim"> · {d.il}</span>}
            {d.kaynak === "il_medyani_tahmini" && (
              <span className="tahmini-badge" title={t("EPDK ilçe bazlı veri yayınlamıyor. Bu değer, ildeki EPDK medyan fiyatına dayanan yaklaşık bir değerdir.", "EPDK does not publish district-level data. This value is an estimate based on the province's median EPDK price.")}>
                {t("Yaklaşık", "Approx.")}
              </span>
            )}
          </span>
          <button className={"fav-btn" + (favorites.has(d.id) ? " on" : "")} onClick={(e) => { e.stopPropagation(); toggleFav(d.id); }}>
            <Icon.star filled={favorites.has(d.id)} />
          </button>
        </div>
      }
    >
      <button className="ios-row three-col" onClick={() => onOpen(d)}>
        {FUEL_ORDER.map((key) => {
          const f = d[key], meta = FUEL_META[key];
          return (
            <div className="fuel-col" key={key}>
              <div className="fuel-col-label" style={{ color: meta.color }}>{meta.label}</div>
              <div className="fuel-col-price" style={{ color: meta.color }}>{fmtTL(f.today)}</div>
              <DeltaTag delta={f.delta} />
            </div>
          );
        })}
      </button>
    </IosSection>
  );
}

function SehirlerView({ allDistricts, selectedIl, setPickerOpen, favorites, toggleFav, onOpenDistrict }) {
  const [query, setQuery] = useState("");
  const q = aramaNorm(query).trim();

  // Boş arama kutusunda sadece seçili şehrin ilçeleri; arama varsa tüm Türkiye'de ilçe adına göre ara
  const districts = (q
    ? allDistricts.filter((d) => aramaNorm(d.ilce).includes(q))
    : allDistricts.filter((d) => d.il === selectedIl)
  ).slice().sort((a, b) => { const am = /^merkez$/i.test(a.ilce) ? 0 : 1, bm = /^merkez$/i.test(b.ilce) ? 0 : 1; return am - bm || a.ilce.localeCompare(b.ilce, "tr"); }); // Merkez ilçe her zaman listenin başında

  return (
    <>
      <IosSection>
        <button className="ios-row" onClick={() => setPickerOpen(true)}>
          <span className="ios-row-title">{t("Şehir", "City")}</span>
          <span className="ios-row-value">{selectedIl} <Icon.chevronDown /></span>
        </button>
      </IosSection>
      <div className="ios-search district-search">
        <Icon.search />
        <input placeholder={t("İlçe ara (tüm Türkiye)", "Search district (all Turkey)")} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {q && (
        <div className="search-hint">
          {t(`"${query}" için ${districts.length} sonuç`, `${districts.length} results for "${query}"`)}
        </div>
      )}
      {districts.length === 0 && <div className="empty">{t("Eşleşen ilçe yok.", "No matching district.")}</div>}
      {districts.map((d) => (
        <DistrictCard key={d.id} d={d} favorites={favorites} toggleFav={toggleFav} onOpen={onOpenDistrict} showIl={!!q} />
      ))}
    </>
  );
}

function DistrictSheet({ open, d, favorites, toggleFav, onClose }) {
  const lastRef = useRef(null);
  if (d) lastRef.current = d;
  const shown = d || lastRef.current;
  return (
    <div className={"sheet-overlay" + (open ? " open" : "")} onClick={onClose}>
      <div className="sheet district-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grabber" />
        {shown && (
          <>
            <div className="sheet-header">{shown.ilce} · {shown.il}<SheetKapat onClose={onClose} /></div>
            <div className="sheet-list">
            <IosSection>
              <div className="detail-card">
                <div>
                  <div className="detail-title">{shown.ilce}</div>
                  <div className="detail-sub">{shown.il}</div>
                </div>
                <div className="detail-card-actions">
                  <button className={"fav-btn big" + (favorites.has(shown.id) ? " on" : "")} onClick={() => toggleFav(shown.id)}>
                    <Icon.star filled={favorites.has(shown.id)} />
                  </button>
                </div>
              </div>
            </IosSection>

            <IosSection header={t("Yakıt Fiyatları", "Fuel Prices")}>
              {FUEL_ORDER.map((key) => {
                const f = shown[key], meta = FUEL_META[key];
                return (
                  <div className="ios-row fuel-detail-row" key={key}>
                    <div>
                      <div className="fuel-detail-name" style={{ color: meta.color }}>{meta.label}</div>
                      <div className="fuel-detail-price" style={{ color: meta.color }}>{fmtTL(f.today)} ₺</div>
                      <div className="fuel-detail-yest">{t("Dün:", "Yesterday:")} {fmtTL(f.yesterday)} ₺</div>
                    </div>
                    <div className="fuel-detail-right">
                      <Sparkline values={f.history} color={meta.color} />
                      <DeltaTag delta={f.delta} />
                    </div>
                  </div>
                );
              })}
            </IosSection>

            {shown.kaynak === "il_medyani_tahmini" && (
              <Uyari baslik={t("Bu ilçe fiyatı yaklaşıktır", "This district price is approximate")} className="ilce-uyari">{t("İlin medyan fiyatına ±0,01 TL'lik küçük bir sapma eklenerek hesaplanmıştır. Kesin fiyat için istasyona bakın.", "Calculated as the province's median price plus a tiny (±0.01 TL) offset. Check the station for the exact price.")}</Uyari>
            )}

            </div>
          </>
        )}
        {shown && <SheetTamam onClose={onClose} />}
      </div>
    </div>
  );
}

/* ---------- Değişim sekmesi: liderler + takip + uyarılar ---------- */
function LeaderRow({ d, fuelKey, onOpen }) {
  return (
    <button className="ios-row leader-row" onClick={() => onOpen(d)}>
      <div>
        <div className="ios-row-title">{d.ilce}</div>
        <div className="dim small">{d.il}</div>
      </div>
      <div className="leader-right">
        <span className="leader-price">{fmtTL(d[fuelKey].today)} ₺</span>
        <DeltaTag delta={d[fuelKey].delta} />
      </div>
    </button>
  );
}

function DegisimView({ districts, totemMode, setTotemMode, fuelFilter, setFuelFilter, favorites, districtsMap, toggleFav, onOpenDistrict, ulusalBugun, beklenti, piyasa }) {
  // Beklenen zam/indirim fiyatlara yansıdıysa beklenti notu kalkar (söylenen tarih ne olursa olsun)
  const gerceklesti = useMemo(() => {
    const sonuc = {};
    FUEL_ORDER.forEach((k) => { sonuc[k] = degisimGerceklestiMi(districts, k, beklenti && beklenti[k]); });
    return sonuc;
  }, [districts, beklenti]);
  const sorted = [...districts].sort((a, b) => b[fuelFilter].delta - a[fuelFilter].delta);
  const gainers = sorted.filter((d) => d[fuelFilter].delta > 0.02).slice(0, 3);
  const losers = [...sorted].reverse().filter((d) => d[fuelFilter].delta < -0.02).slice(0, 3);
  const favList = [...favorites].map((id) => districtsMap[id]).filter(Boolean).sort((a, b) => a.ilce.localeCompare(b.ilce, "tr"));

  // Ulusal ortalama — "dün" il/ilçe verisinin ortalamasından hesaplanıyor;
  // "bugün" ise mevcutsa gerçek, anahtarsız ulusal API'den geliyor (daha güncel).
  const nat = useMemo(() => {
    const sums = { benzin: [0, 0, 0], motorin: [0, 0, 0], lpg: [0, 0, 0] }; // [todayToplam, yesterdayToplam, gecerliSayisi]
    for (const d of districts) {
      for (const k of FUEL_ORDER) {
        const f = d[k];
        if (typeof f.today === "number" && typeof f.yesterday === "number") {
          sums[k][0] += f.today; sums[k][1] += f.yesterday; sums[k][2] += 1;
        }
      }
    }
    const today = {}, yesterday = {};
    for (const k of FUEL_ORDER) {
      const n = sums[k][2] || 1;
      today[k] = ulusalBugun?.[k] ?? (sums[k][2] ? round2(sums[k][0] / n) : null);
      yesterday[k] = sums[k][2] ? round2(sums[k][1] / n) : null;
    }
    return { today, yesterday };
  }, [districts, ulusalBugun]);

  return (
    <>
      <NextChangeSection beklenti={beklenti} gerceklesti={gerceklesti} piyasa={piyasa} />
      <PulseWidget mode={totemMode} nat={nat[totemMode]} onToggle={() => setTotemMode((m) => (m === "today" ? "yesterday" : "today"))} />
      <Segmented options={FUEL_ORDER.map((k) => ({ value: k, label: FUEL_META[k].label }))} value={fuelFilter} onChange={setFuelFilter} />

      <IosSection header={t("Bugün En Çok Zamlananlar", "Biggest Increases Today")}>
        {gainers.length === 0 && <div className="ios-row"><span className="dim">{t("Bugün bu yakıtta zam yok.", "No increase for this fuel today.")}</span></div>}
        {gainers.map((d) => <LeaderRow key={d.id} d={d} fuelKey={fuelFilter} onOpen={onOpenDistrict} />)}
      </IosSection>

      <IosSection header={t("Bugün En Çok İnenler", "Biggest Decreases Today")}>
        {losers.length === 0 && <div className="ios-row"><span className="dim">{t("Bugün bu yakıtta indirim yok.", "No decrease for this fuel today.")}</span></div>}
        {losers.map((d) => <LeaderRow key={d.id} d={d} fuelKey={fuelFilter} onOpen={onOpenDistrict} />)}
      </IosSection>

      <IosSection header={t("Takip Ettiklerim", "Following")}>
        {favList.length === 0 && <div className="ios-row"><span className="dim">{t("Şehirler sekmesinde bir ilçenin yıldızına dokun.", "Tap a district's star in the Cities tab.")}</span></div>}
        {favList.map((d) => (
          <button className="ios-row takip-row" key={d.id} onClick={() => onOpenDistrict(d)}>
            <div className="ios-row-title">{d.ilce} <span className="dim">· {d.il}</span></div>
            <div className="takip-prices">
              {FUEL_ORDER.map((key) => <span key={key} style={{ color: FUEL_META[key].color }}>{fmtTL(d[key].today)}</span>)}
            </div>
          </button>
        ))}
      </IosSection>

    </>
  );
}

/* ---------- Hakkında sekmesi ---------- */
/* ---------- Haberler sekmesi ---------- */
function fmtHaberTarih(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleDateString(LOC, LANG_EN ? { month: "long", day: "numeric" } : { day: "numeric", month: "long" }) + " · " +
    d.toLocaleTimeString(LOC, { hour: "2-digit", minute: "2-digit" });
}

// iOS tarzı hap (kapsül) kapat düğmesi — tüm alt sayfalarda ortak
function SheetKapat({ onClose }) {
  return (
    <button className="sheet-kapat" onClick={onClose} aria-label={t("Kapat", "Close")}>
      <Icon.close width="14" height="14" strokeWidth="2.6" />
    </button>
  );
}

// Sağ altta, başparmağın erişeceği yerde tikle kapatma düğmesi
function SheetTamam({ onClose }) {
  return (
    <button className="sheet-tamam" onClick={onClose} aria-label={t("Tamam", "Done")}>
      <Icon.check className="sheet-tamam-ikon" />
    </button>
  );
}

const hexRgb = (hex) => { const n = parseInt(String(hex).replace("#", ""), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgbHex = (r, g, b) => "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase();
const rgbHsl = (r, g, b) => {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return [h, s * 100, l * 100];
};

// Serbest renk paneli: Izgara / Tayf / Sürgüler
function RenklerPaneli({ open, hex, onClose, onPick }) {
  const [sekme, setSekme] = useState("surguler");
  const [metin, setMetin] = useState(hex.replace("#", "").toUpperCase());
  const [r, g, b] = hexRgb(hex);
  const [h, sa, l] = rgbHsl(r, g, b);
  const [hsl, setHsl] = useState([h, sa, l]);
  useEffect(() => { setMetin(hex.replace("#", "").toUpperCase()); }, [hex]);
  useEffect(() => { if (open) setHsl(rgbHsl(...hexRgb(hex))); }, [open]);
  const rgbDegis = (i, v) => { const c = [r, g, b]; c[i] = +v; onPick(rgbHex(...c)); };
  const hslDegis = (i, v) => { const c = [...hsl]; c[i] = +v; setHsl(c); onPick(hslHex(c[0], c[1], c[2])); };
  const kanal = (ad, i, v, a0, a1) => (
    <div className="rp-satir" key={ad}>
      <div className="rp-etiket">{ad}</div>
      <div className="rp-sira">
        <input className="rs" type="range" min="0" max="255" value={v} onChange={(e) => rgbDegis(i, e.target.value)}
          style={{ background: `linear-gradient(90deg,${a0},${a1})` }} />
        <div className="rp-sayi">{v}</div>
      </div>
    </div>
  );
  const c0 = (i, v) => { const c = [r, g, b]; c[i] = v; return `rgb(${c[0]},${c[1]},${c[2]})`; };
  return (
    <div className={"sheet-overlay" + (open ? " open" : "")} onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grabber" />
        <div className="sheet-header">{t("Renkler", "Colors")}<SheetKapat onClose={onClose} /></div>
        <div className="sheet-list">
          <div className="rp-sekmeler">
            {[["izgara", t("Izgara", "Grid")], ["tayf", t("Tayf", "Spectrum")], ["surguler", t("Sürgüler", "Sliders")]].map(([k, ad]) => (
              <button key={k} className={sekme === k ? "on" : ""} onClick={() => setSekme(k)}>{ad}</button>
            ))}
          </div>
          {sekme === "izgara" && (
            <div className="palet-grid" style={{ marginTop: 14 }}>
              {SERBEST_PALET.map((x) => (
                <button key={x} className={"palet-hucre" + (x.toLowerCase() === hex.toLowerCase() ? " secili" : "")} style={{ background: x }} onClick={() => onPick(x)} aria-label={x}>
                  {x.toLowerCase() === hex.toLowerCase() && <Icon.check className="palet-tik" />}
                </button>
              ))}
            </div>
          )}
          {sekme === "tayf" && (
            <>
              <div className="rp-satir"><div className="rp-etiket">{t("TON", "HUE")}</div>
                <div className="rp-sira"><input className="rs" type="range" min="0" max="360" value={Math.round(hsl[0])} onChange={(e) => hslDegis(0, e.target.value)}
                  style={{ background: "linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)" }} /><div className="rp-sayi">{Math.round(hsl[0])}</div></div></div>
              <div className="rp-satir"><div className="rp-etiket">{t("CANLILIK", "SATURATION")}</div>
                <div className="rp-sira"><input className="rs" type="range" min="0" max="100" value={Math.round(hsl[1])} onChange={(e) => hslDegis(1, e.target.value)}
                  style={{ background: `linear-gradient(90deg,${hslHex(hsl[0], 0, hsl[2])},${hslHex(hsl[0], 100, hsl[2])})` }} /><div className="rp-sayi">{Math.round(hsl[1])}</div></div></div>
              <div className="rp-satir"><div className="rp-etiket">{t("AÇIKLIK", "LIGHTNESS")}</div>
                <div className="rp-sira"><input className="rs" type="range" min="10" max="90" value={Math.round(hsl[2])} onChange={(e) => hslDegis(2, e.target.value)}
                  style={{ background: `linear-gradient(90deg,${hslHex(hsl[0], hsl[1], 10)},${hslHex(hsl[0], hsl[1], 50)},${hslHex(hsl[0], hsl[1], 90)})` }} /><div className="rp-sayi">{Math.round(hsl[2])}</div></div></div>
            </>
          )}
          {sekme === "surguler" && (
            <>
              {kanal(t("KIRMIZI", "RED"), 0, r, c0(0, 0), c0(0, 255))}
              {kanal(t("YEŞİL", "GREEN"), 1, g, c0(1, 0), c0(1, 255))}
              {kanal(t("MAVİ", "BLUE"), 2, b, c0(2, 0), c0(2, 255))}
            </>
          )}
          <div className="rp-alt">
            <span className="rp-onizleme" style={{ background: hex }} />
            <span className="rp-hex-et">{t("Onaltılık Renk Kodu", "Hex Color Code")}</span>
            <input className="rp-hex" value={metin} maxLength={6} autoCapitalize="characters" spellCheck={false}
              onChange={(e) => {
                const v = e.target.value.replace(/[^0-9a-f]/gi, "").toUpperCase().slice(0, 6);
                setMetin(v);
                if (v.length === 6) onPick("#" + v);
              }} />
          </div>
        </div>
        <SheetTamam onClose={onClose} />
      </div>
    </div>
  );
}

// Tek dokunuşla açılıp kapanan uyarı kutusu (varsayılan kapalı, yer kaplamaz)
function Uyari({ baslik, className = "", children }) {
  const [acik, setAcik] = useState(false);
  return (
    <div className={"nc-uyari " + className + (acik ? " acik" : "")}>
      <button className="uyari-baslik" onClick={() => setAcik(!acik)} aria-expanded={acik}>
        <Icon.info className="nc-info" />
        <span className="uyari-b">{baslik}</span>
        <Icon.chevronDown className="uyari-ok" />
      </button>
      {acik && <div className="uyari-metin">{children}</div>}
    </div>
  );
}

// Fiyat verisinin son güncelleme zamanı; 30 saatten eskiyse uyarı kutusuna döner
function VeriDurumu({ guncelleme, cevrimdisi }) {
  if (!guncelleme) return null;
  const d = new Date(guncelleme);
  if (isNaN(d)) return null;
  const eski = (Date.now() - d.getTime()) / 36e5 > 30;
  const zaman = fmtHaberTarih(guncelleme);
  if (cevrimdisi) {
    return (
      <Uyari baslik={t("İnternet yok, kayıtlı fiyatlar gösteriliyor", "No internet — showing saved prices")} className="veri-eski">{t("Son güncelleme:", "Last updated:")} {zaman}. {t("İnternet gelince veriler kendiliğinden yenilenir.", "Data refreshes automatically when you're back online.")}</Uyari>
    );
  }
  return eski ? (
    <Uyari baslik={t("Fiyat verisi güncel olmayabilir", "Price data may be out of date")} className="veri-eski">{t("Son güncelleme:", "Last updated:")} {zaman}.</Uyari>
  ) : (
    <div className="veri-durum">{t("Fiyatlar son güncelleme:", "Prices last updated:")} {zaman}</div>
  );
}

function HaberCard({ h }) {
  return (
    <a className="haber-card" href={h.link} target="_blank" rel="noopener noreferrer">
      <div className="haber-baslik">{h.baslik}</div>
      {h.ozet && <div className="haber-ozet">{h.ozet}</div>}
      <div className="haber-alt">
        <span className="haber-alt-left">
          {h.kaynak && <span className="haber-kaynak">{h.kaynak}</span>}
          <span className="haber-tarih">{fmtHaberTarih(h.tarih)}</span>
        </span>
        <span className="haber-devam">{t("Habere git", "Read article")} <Icon.chevronRight className="chev" /></span>
      </div>
    </a>
  );
}

function HaberlerView({ haberler, guncelleme }) {
  return (
    <>
      <IosSection header={t("Petrol ve Akaryakıt Gündemi", "Oil & Fuel News")}>
        {haberler.length === 0 ? (
          <div className="empty">{t("Şu anda gösterilecek bir haber yok.", "No news to show right now.")}</div>
        ) : (
          <div className="haber-list">
            {haberler.map((h) => <HaberCard key={h.id} h={h} />)}
          </div>
        )}
        {guncelleme && (
          <div className="ios-section-footer">{t("Son güncelleme:", "Last updated:")} {fmtHaberTarih(guncelleme)}. {t("Başlıklar birden fazla ajansın RSS beslemesinden otomatik süzülür; yorum ya da analiz içermez.", "Headlines are filtered automatically from several news agencies' RSS feeds (in Turkish); no commentary or analysis.")}</div>
        )}
      </IosSection>
    </>
  );
}

function KaynakContent() {
  return (
    <>
      <IosSection header={t("Fiyatlar Nereden Geliyor", "Where Prices Come From")}>
        <div className="ios-row text-row">
          {t("Benzin, motorin ve LPG (Otogaz) il fiyatları, EPDK'nin resmi Bayi Satış Fiyatı Bildirim Sistemi'nden (bildirim.epdk.gov.tr) çekilir; o ildeki tüm firmaların bildirdiği fiyatların medyanı kullanılır.", "Province-level gasoline, diesel and LPG (autogas) prices are taken from EPDK's official Dealer Sales Price Notification System (bildirim.epdk.gov.tr); the median of the prices reported by all companies in that province is used.")}
        </div>
        <div className="ios-row text-row">
          {t("EPDK ilçe bazında ayrı bir bildirim yayınlamıyor. Bu yüzden ilçe fiyatları, ilin medyan fiyatına ilçe adından türetilen çok küçük (±0,01 TL), sabit ve rastgele olmayan bir sapma eklenerek hesaplanır. Bu gerçek bir ilçe farkı değildir — kartlarda \"Yaklaşık\" etiketiyle açıkça belirtilir.", "EPDK does not publish a separate notification for each district. So district prices are calculated as the province's median price plus a very small (±0.01 TL), fixed, non-random offset derived from the district name. This is not a real district difference — cards clearly mark it with an \"Estimated\" label.")}
        </div>
      </IosSection>
      <IosSection header={t("Veri Sürekliliği", "Data Continuity")}>
        <div className="ios-row text-row">
          {t("Bir il için o günkü veri EPDK'dan hiç çekilemezse, o ilin son bilinen fiyatı korunur; veri aniden kaybolmaz.", "If a province's data for the day cannot be retrieved from EPDK at all, the province's last known price is kept; data does not suddenly disappear.")}
        </div>
        <div className="ios-row text-row">
          {t("Ulusal Nabız sekmesindeki ülke geneli rakam da EPDK'nin resmi günlük \"Bayi Satış Fiyatı Bülteni\"nden geliyor. EPDK'nin kendi tanımına göre bu, dağıtıcıların İstanbul İli Avrupa Yakası'ndaki bayileri adına beyan ettiği fiyatların ortalaması — 81 ilin düz ortalaması değil, ama sektörde ve basında \"ulusal referans fiyat\" olarak yaygın kullanılan resmi EPDK rakamı. Bülten o gün çekilemezse, son bilinen değer korunur.", "The nationwide figure in the National Pulse widget also comes from EPDK's official daily \"Dealer Sales Price Bulletin\". By EPDK's own definition it is the average of the prices distributors declare for their dealers on the European side of Istanbul — not a plain average of the 81 provinces, but the official EPDK figure widely used in the industry and press as the \"national reference price\". If the bulletin cannot be retrieved that day, the last known value is kept.")}
        </div>
      </IosSection>
      <IosSection header={t("Nasıl Çalışıyor", "How It Works")}>
        <div className="ios-row text-row">
          {t("Uygulama fiyatları istemcide üretmiyor; açılışta tek bir JSON dosyasını (fiyatlar.json) çekip gösteriyor. Bu dosya, GitHub Actions üzerinde otomatik çalışan bir script tarafından günde birkaç kez yeniden üretilip yayınlanıyor; uygulama her açılışta o dosyanın en güncel halini indirir.", "The app does not generate prices on the device; on launch it downloads a single JSON file (fiyatlar.json) and displays it. That file is regenerated and published several times a day by a script running automatically on GitHub Actions; the app downloads the latest version every time it opens.")}
        </div>
      </IosSection>
      <IosSection header={t("Neden Gerçek İlçe Verisi Yok", "Why There Is No Real District Data")}>
        <div className="ios-row text-row">
          {t("Türkiye'de hiçbir kaynak (EPDK dahil) ilçe bazında farklı pompa fiyatı yayınlamıyor; dağıtıcı şirketler de kendi sitelerinde il/ilçe bazlı fiyat sorgulaması sunmuyor.", "No source in Turkey (including EPDK) publishes different pump prices by district, and distributors don't offer a province/district price lookup on their own sites either.")}
        </div>
      </IosSection>
    </>
  );
}

/* ---------- tema seçici (açılır sayfa) ---------- */
const HAREKET_ACIKLAMA = {
  yok: ["Simgeler hareketsiz kalır.", "Icons stay still."],
  zip: ["Dokunulan simge yukarı zıplar ve yerine oturur.", "The tapped icon bounces up and settles back."],
  sal: ["Dokunulan simge sağa sola sallanır.", "The tapped icon wiggles side to side."],
  nab: ["Aktif sekmenin simgesi sürekli nabız gibi atar.", "The active tab icon keeps pulsing like a heartbeat."],
  yay: ["Simge yaylanır, etrafında ince bir halka yayılır.", "The icon springs and a thin ring ripples out."],
};
const MENU_ACIKLAMA = {
  klasik: ["Üstte ince bir çizgi kayar, seçili sekme hafif boyanır.", "A thin line slides on top and the selected tab is lightly tinted."],
  cam: ["Buzlu cam bir kapsül kayar; parmakla sürükleyebilirsin.", "A frosted-glass capsule slides; you can drag it with a finger."],
  kabarcik: ["Parlak yuvarlak bir daire ikonun arkasında kayar.", "A glossy round bubble slides behind the icon."],
  hap: ["Dolu renkli bir kapsül kayar; yazı ve simge beyaza döner.", "A solid colored pill slides; text and icon turn white."],
  cizgi: ["Üstte parlak kalın bir çizgi kayar.", "A bright bold bar slides along the top."],
};
// İnce çizgili küçük simgeler (seçenek düğmeleri için)
function SecenekIkon({ id }) {
  const P = {
    "h-yok": <><circle cx="12" cy="12" r="7.5" /><path d="M6.7 17.3l10.6-10.6" /></>,
    "h-zip": <><path d="M5 18h14" /><path d="M8 14c0-4 2-6 4-9 2 3 4 5 4 9" /></>,
    "h-sal": <><path d="M12 4v12" /><path d="M7 20c2-2 8-2 10 0" /><path d="M8 7c-2 1-3 3-3 5M16 7c2 1 3 3 3 5" /></>,
    "h-nab": <path d="M3 12h4l2-6 3 12 2.5-8 1.5 2H21" />,
    "h-yay": <><circle cx="12" cy="12" r="3" /><circle cx="12" cy="12" r="7.5" /></>,
    "m-klasik": <><path d="M4 5h16" /><rect x="5" y="9" width="14" height="10" rx="2" /></>,
    "m-cam": <rect x="4" y="7" width="16" height="10" rx="5" />,
    "m-kabarcik": <circle cx="12" cy="12" r="7" />,
    "m-hap": <rect x="3" y="8" width="18" height="8" rx="4" />,
    "m-cizgi": <><path d="M8 4h8" strokeWidth="2.4" /><path d="M6 12h12M6 17h12" /></>,
  };
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{P[id]}</svg>;
}

function DilPicker({ open, onClose }) {
  const [secim, setSecim] = useState(() => dilTercihiOku());
  return (
    <div className={"sheet-overlay" + (open ? " open" : "")} onClick={onClose}>
      <div className="sheet sheet-kucuk" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grabber" />
        <div className="sheet-header">{t("Dil", "Language")}<SheetKapat onClose={onClose} /></div>
        <div className="sheet-list">
          <div className="mod-satir">
            {[["sistem", t("Sistem", "System")], ["tr", "Türkçe"], ["en", "English"]].map(([id, ad]) => (
              <button key={id} className={"mod-btn" + (secim === id ? " secili" : "")} onClick={() => setSecim(id)}>{ad}</button>
            ))}
          </div>
          <div className="ios-section-footer">{t("Sistem seçiliyken uygulama cihazının dilini kullanır (Türkçe cihazda Türkçe, diğerlerinde İngilizce). Değişiklik için uygulama yeniden başlar.", "With System selected, the app follows your device's language (Turkish on a Turkish device, English otherwise). The app restarts to apply a change.")}</div>
          {secim !== dilTercihiOku() && (
            <button className="dil-uygula-btn" onClick={() => dilTercihiAyarla(secim)}>{t("Uygula ve Yeniden Başlat", "Apply and Restart")}</button>
          )}
        </div>
      </div>
    </div>
  );
}
function YaziStiliPicker({ open, current, onClose, onSelect }) {
  return (
    <div className={"sheet-overlay" + (open ? " open" : "")} onClick={onClose}>
      <div className="sheet sheet-kucuk" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grabber" />
        <div className="sheet-header">{t("Yazı Stili", "Text Style")}<SheetKapat onClose={onClose} /></div>
        <div className="sheet-list">
          <div className="mod-satir">
            {[["klasik", t("Klasik", "Classic")], ["site", t("Site", "Site")]].map(([id, ad]) => (
              <button key={id} className={"mod-btn" + (current === id ? " secili" : "")} onClick={() => onSelect(id)}>{ad}</button>
            ))}
          </div>
          <div className="ios-section-footer">{t("\"Site\" stili şurada kullanılır: ekran başlıkları (Şehirler, Değişim, Haberler, Hakkında), \"Yakıt Nabzı\" uygulama adı ve haber başlıkları.", "\"Site\" style is used in: screen titles (Şehirler, Değişim, Haberler, Hakkında), the \"Yakıt Nabzı\" app name and news headlines.")}</div>
        </div>
      </div>
    </div>
  );
}
function ThemePicker({ open, current, onClose, onSelect, accent, onSelectAccent, ozelRenk, onSelectOzel, hareket, menuStil, onAnim, mod, onMod }) {
  const [onizle, setOnizle] = useState(0); // seçenek düğmesinde animasyonu yeniden oynatır
  const [paletAcik, setPaletAcik] = useState(false); // serbest palet varsayılan kapalı, V ile açılır
  const listeRef = useRef(null);
  const paletiDegistir = () => {
    const yeni = !paletAcik;
    setPaletAcik(yeni);
    if (yeni) setTimeout(() => { if (listeRef.current) listeRef.current.scrollTo({ top: listeRef.current.scrollHeight, behavior: "smooth" }); }, 60);
  };
  return (
    <>
    <div className={"sheet-overlay" + (open ? " open" : "")} onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grabber" />
        <div className="sheet-header">{t("Görünüm", "Appearance")}<SheetKapat onClose={onClose} /></div>
        <div className="sheet-list" ref={listeRef}>
          <div className="mod-satir">
            {[["acik", t("Açık", "Light")], ["koyu", t("Koyu", "Dark")], ["sistem", t("Sistem", "System")]].map(([id, ad]) => (
              <button key={id} className={"mod-btn" + (mod === id ? " secili" : "")} onClick={() => onMod(id)}>{ad}</button>
            ))}
          </div>
          <div className="ios-card">
            <TemaGrup theme={current} onSelect={onSelect} />
          </div>

          <div className="ios-section-header sticky">{t("Vurgu Rengi", "Accent Color")}</div>
          <div className="renk-grid">
            {ACCENT_ORDER.map((key) => {
              const a = ACCENTS[key];
              const secili = key === accent;
              return (
                <button key={key} className={"renk-kart" + (secili ? " secili" : "")} onClick={() => onSelectAccent(key)}>
                  <span className="renk-nokta" style={{ background: a.hex }} />
                  <span className="renk-ad">{a.name}</span>
                  {secili && <span className="renk-tik"><Icon.check /></span>}
                </button>
              );
            })}
            <button className={"renk-kart" + (accent === "ozel" ? " secili" : "")} onClick={() => setPaletAcik(true)}>
              <span className="renk-nokta" style={{ background: accent === "ozel" && ozelRenk ? ozelRenk : "conic-gradient(#e63946,#f4a261,#e9c46a,#2a9d8f,#3b7de0,#7e5fa8,#e63946)" }} />
              <span className="renk-ad">{t("Serbest Palet", "Custom Palette")}</span>
              {accent === "ozel" && <span className="renk-tik"><Icon.check /></span>}
            </button>
          </div>
          <div className="ios-section-header sticky">{t("Sekme Hareketi", "Tab Motion")}</div>
          <div className="secenek-not">{t("Alt sekmeye dokununca simgenin canlı hareketi.", "The live motion of the icon when you tap a bottom tab.")}</div>
          <div className="chip-satir">
            {HAREKETLER.map(([id, tr, en]) => (
              <button key={id || "yok"} className={"secenek-chip" + (id === hareket ? " secili" : "")} onClick={() => { onAnim(id, menuStil); setOnizle((n) => n + 1); }}>
                <span key={id === hareket ? "p" + onizle : "s"} className={"ca ca-" + (id || "yok") + (id === hareket ? " go on" : "")}><SecenekIkon id={"h-" + (id || "yok")} /></span>
                <span>{t(tr, en)}</span>
              </button>
            ))}
          </div>
          <div className="secenek-aciklama">{t(HAREKET_ACIKLAMA[hareket || "yok"][0], HAREKET_ACIKLAMA[hareket || "yok"][1])}</div>

          <div className="ios-section-header sticky">{t("Menü Stili", "Menu Style")}</div>
          <div className="secenek-not">{t("Alt menüde seçili sekmeyi gösteren göstergenin biçimi ve kayışı.", "The shape and slide of the indicator that marks the selected tab.")}</div>
          <div className="chip-satir">
            {MENU_STILLERI.map(([id, tr, en]) => (
              <button key={id} className={"secenek-chip" + (id === menuStil ? " secili" : "")} onClick={() => onAnim(hareket, id)}>
                <span className="ca"><SecenekIkon id={"m-" + id} /></span>
                <span>{t(tr, en)}</span>
              </button>
            ))}
          </div>
          <div className="secenek-aciklama">{t(MENU_ACIKLAMA[menuStil][0], MENU_ACIKLAMA[menuStil][1])}</div>
          <div className="ios-section-footer">{t("Seçtiğin görünüm bu cihazda kaydedilir.", "Your appearance choice is saved on this device.")}</div>
        </div>
        <SheetTamam onClose={onClose} />
      </div>
    </div>
    <RenklerPaneli open={open && paletAcik} hex={accentHex(accent, ozelRenk)} onClose={() => setPaletAcik(false)} onPick={onSelectOzel} />
    </>
  );
}

const LISANS_MIT = "Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the \"Software\"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.";
const LISANS_OFL = "SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007 -----------------------------------------------------------\n\nPREAMBLE\nThe goals of the Open Font License (OFL) are to stimulate worldwide development of collaborative font projects, to support the font creation efforts of academic and linguistic communities, and to provide a free and open framework in which fonts may be shared and improved in partnership with others.\n\nThe OFL allows the licensed fonts to be used, studied, modified and redistributed freely as long as they are not sold by themselves. The fonts, including any derivative works, can be bundled, embedded, redistributed and/or sold with any software provided that any reserved names are not used by derivative works. The fonts and derivatives, however, cannot be released under any other type of license. The requirement for fonts to remain under this license does not apply to any document created using the fonts or their derivatives.\n\nDEFINITIONS\n\"Font Software\" refers to the set of files released by the Copyright Holder(s) under this license and clearly marked as such. This may include source files, build scripts and documentation.\n\n\"Reserved Font Name\" refers to any names specified as such after the copyright statement(s).\n\n\"Original Version\" refers to the collection of Font Software components as distributed by the Copyright Holder(s).\n\n\"Modified Version\" refers to any derivative made by adding to, deleting, or substituting -- in part or in whole -- any of the components of the Original Version, by changing formats or by porting the Font Software to a new environment.\n\n\"Author\" refers to any designer, engineer, programmer, technical writer or other person who contributed to the Font Software.\n\nPERMISSION & CONDITIONS\nPermission is hereby granted, free of charge, to any person obtaining a copy of the Font Software, to use, study, copy, merge, embed, modify, redistribute, and sell modified and unmodified copies of the Font Software, subject to the following conditions:\n\n1) Neither the Font Software nor any of its individual components, in Original or Modified Versions, may be sold by itself.\n\n2) Original or Modified Versions of the Font Software may be bundled, redistributed and/or sold with any software, provided that each copy contains the above copyright notice and this license. These can be included either as stand-alone text files, human-readable headers or in the appropriate machine-readable metadata fields within text or binary files as long as those fields can be easily viewed by the user.\n\n3) No Modified Version of the Font Software may use the Reserved Font Name(s) unless explicit written permission is granted by the corresponding Copyright Holder. This restriction only applies to the primary font name as presented to the users.\n\n4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font Software shall not be used to promote, endorse or advertise any Modified Version, except to acknowledge the contribution(s) of the Copyright Holder(s) and the Author(s) or with their explicit written permission.\n\n5) The Font Software, modified or unmodified, in part or in whole, must be distributed entirely under this license, and must not be distributed under any other license. The requirement for fonts to remain under this license does not apply to any document created using the Font Software.\n\nTERMINATION\nThis license becomes null and void if any of the above conditions are not met.\n\nDISCLAIMER\nTHE FONT SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM OTHER DEALINGS IN THE FONT SOFTWARE.";
const LISANS_YAZILIM = [
  { ad: "React", sahip: "© Facebook, Inc. and its affiliates" },
] /*LISANS_EK*/;
const LISANS_FONTLAR = [["Anton", "2020 The Anton Project Authors"], ["DM Serif Display", "2014-2017 Adobe Systems Incorporated, 2019 Google LLC"], ["Fraunces", "2020 The Fraunces Project Authors"], ["JetBrains Mono", "2020 The JetBrains Mono Project Authors"], ["Manrope", "2019 The Manrope Project Authors"], ["Oswald", "2016 The Oswald Project Authors"], ["Sora", "2019 The Sora Project Authors"], ["Space Grotesk", "2020 The Space Grotesk Project Authors"]];

function LisansContent() {
  return (
    <>
      <IosSection header={t("Yazılım Bileşenleri (MIT Lisansı)", "Software Components (MIT License)")}>
        {LISANS_YAZILIM.map((x) => (
          <div key={x.ad} className="ios-row text-row"><b>{x.ad}</b>{" "}— {x.sahip}</div>
        ))}
        <pre className="lisans-metin">{LISANS_MIT}</pre>
      </IosSection>
      <IosSection header={t("Yazı Tipleri (SIL Open Font License 1.1)", "Fonts (SIL Open Font License 1.1)")}>
        {LISANS_FONTLAR.map((x) => (
          <div key={x[0]} className="ios-row text-row"><b>{x[0]}</b>{" "}— © {x[1]}</div>
        ))}
        <pre className="lisans-metin">{LISANS_OFL}</pre>
      </IosSection>
    </>
  );
}

const TEMA_AILELERI = [
  ["klasik", "Klasik", ["ios", "win2000", "defter", "saha", "retro", "retro_1"]],
  ["sicak", "Sıcak", ["retro_2", "retro_4", "retro_6", "retro_8", "retro_10", "pastel_4"]],
  ["serin", "Serin", ["retro_5", "retro_7", "retro_9", "pastel_1", "pastel_3", "pastel_8"]],
  ["doga", "Doğa", ["retro_3", "pastel_2", "pastel_6", "pastel_10", "pastel_11", "pastel_12"]],
];
function TemaGrup({ theme, onSelect }) {
  const bul = (k) => TEMA_AILELERI.findIndex((a) => a[2].includes(k));
  const [aile, setAile] = useState(Math.max(0, bul(theme)));
  useEffect(() => { const i = bul(theme); if (i >= 0) setAile(i); }, [theme]);
  const anahtarlar = TEMA_AILELERI[aile][2].filter((k) => THEMES[k]);
  return (
    <div className="tg">
      <div className="tg-chips">
        {TEMA_AILELERI.map((a, i) => (
          <button key={a[0]} className={"tg-chip" + (i === aile ? " on" : "")} onClick={() => setAile(i)}>{a[1]}</button>
        ))}
      </div>
      <div className="tg-grid">
        {anahtarlar.map((k) => {
          const T = THEMES[k];
          const ad = k.indexOf("_") > 0 ? T.name.split(" · ")[1] : T.name;
          return (
            <button key={k} className={"tg-tile" + (k === theme ? " sel" : "")} onClick={() => onSelect(k)} style={{ ...T.vars, background: "var(--sayfa)" }} aria-label={T.name}>
              <span className="tg-kart">
                <span className="tg-ad2" style={{ color: "var(--metin)", fontFamily: "var(--font-body)" }}>{ad}</span>
                <span className="tg-noktalar"><i style={{ background: "var(--motorin)" }} /><i style={{ background: "var(--benzin)" }} /><i style={{ background: "var(--lpg)" }} /><b style={{ background: "var(--aksan)" }} /></span>
              </span>
              {k === theme && <span className="tg-tik"><Icon.check /></span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function HakkindaView({ onOpenSub, onRate, onFeedback, onShare, showToast, theme, onOpenTheme, onOpenDil, yaziStili, onOpenYaziStili }) {
  return (
    <div className="hk">
      <div className="app-header-card">
        <div className="app-icon"><Icon.pump /></div>
        <div className="hk-metin">
          <div className="app-name">{t("Yakıt Nabzı", "Fuel Pulse")}</div>
          <div className="app-tag">{t("Türkiye geneli akaryakıt fiyat değişim takipçisi", "Fuel price change tracker for all of Turkey")}</div>
          <div className="app-version">V.{typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "1.0"}</div>
        </div>
      </div>

      <IosSection header={t("Görünüm", "Appearance")}>
        <SettingsRow
          icon={<Icon.palette />}
          color="var(--aksan)"
          label={t("Tema", "Theme")}
          trailing={<span className="ios-row-value">{THEMES[theme].name} <Icon.chevronRight className="chev" /></span>}
          onClick={onOpenTheme}
        />
        <SettingsRow
          icon={<Icon.globe />}
          color="var(--bilgi)"
          label={t("Dil", "Language")}
          trailing={<span className="ios-row-value">{{ sistem: t("Sistem", "System"), tr: "Türkçe", en: "English" }[dilTercihiOku()]} <Icon.chevronRight className="chev" /></span>}
          onClick={onOpenDil}
        />
        <SettingsRow
          icon={<Icon.textStyle />}
          color="var(--bilgi)"
          label={t("Yazı Stili", "Text Style")}
          trailing={<span className="ios-row-value">{{ klasik: t("Klasik", "Classic"), site: t("Site", "Site") }[yaziStili]} <Icon.chevronRight className="chev" /></span>}
          onClick={onOpenYaziStili}
        />
      </IosSection>

      <IosSection header={t("Ayarlar", "Settings")}>
        <SettingsRow icon={<Icon.database />} color="var(--bilgi)" label={t("Veri Kaynağı", "Data Source")} onClick={() => onOpenSub("kaynak")} />
        <SettingsRow icon={<Icon.lock />} color="var(--notr)" label={t("Gizlilik İlkesi", "Privacy Policy")} onClick={() => window.open(GIZLILIK_URL, "_blank", "noopener")} />
        <SettingsRow icon={<Icon.license />} color="var(--bilgi)" label={t("Açık Kaynak Lisansları", "Open Source Licenses")} onClick={() => onOpenSub("lisans")} />
      </IosSection>

      <IosSection header={t("Uygulamalarımız", "Our Apps")}>
        <SettingsRow icon={<Icon.ledger />} color="#C74725" label="Kasa Defteri CK" onClick={() => window.open("https://apps.apple.com/app/id6833670975", "_blank", "noopener")} />
        <SettingsRow icon={<Icon.calculator />} color="#4A6FA5" label="Hesap Makinesi Hudhud" onClick={() => window.open("https://apps.apple.com/app/hudhud-hesap-makinesi/id6836351881", "_blank", "noopener")} />
        <SettingsRow icon={<Icon.tree />} color="#2E7D6B" label={t("Soyağacım", "Soyağacım")} onClick={() => window.open("https://apps.apple.com/app/id6836665022", "_blank", "noopener")} />
        <SettingsRow icon={<Icon.speech />} color="#8E4FA6" label="Dilbaz Berra" onClick={() => window.open("https://apps.apple.com/app/id6841350236", "_blank", "noopener")} />
        <SettingsRow icon={<Icon.walletFlow />} color="#8A6D3B" label="Gelir Gider Hudhud" trailing={<span className="ios-row-value">{t("Yakında", "Coming soon")}</span>} onClick={() => window.open("https://www.hudhudapps.com", "_blank", "noopener")} />
      </IosSection>

      <div className="about-footer">
        {t("EPDK veya resmi bir kurumla bağlantılı değildir.", "Not affiliated with EPDK or any official institution.")}
        <br />
        <a href="https://www.hudhudapps.com" target="_blank" rel="noopener noreferrer">www.hudhudapps.com</a> · <a href="mailto:destek@hudhudapps.com">destek@hudhudapps.com</a>
        <br />
        {t("Telif hakkı CK © 2026 Tüm hakları saklıdır.", "Copyright CK © 2026 All rights reserved.")}
        <br />
        Hudhud Apps. Ahmet Rauf Küçük
      </div>
    </div>
  );
}

/* ---------- alt sekme çubuğu ---------- */
const HAREKETLER = [["", "Yok", "None"], ["zip", "Zıplama", "Bounce"], ["sal", "Sallanma", "Wiggle"], ["nab", "Nabız", "Pulse"], ["yay", "Yay-Halka", "Spring Ring"]];
const MENU_STILLERI = [["klasik", "Klasik", "Classic"], ["cam", "Sıvı cam", "Liquid glass"], ["kabarcik", "Yuvarlak", "Round"], ["hap", "Hap", "Pill"], ["cizgi", "Çizgi", "Line"]];
const hexToRgba = (hex, a = 1) => {
  const h = String(hex).replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
function TabBar({ tab, setTab, haberlerAcik, hareket, menuStil, accent }) {
  const items = [
    { id: "sehirler", label: t("Şehirler", "Cities"), Icon: Icon.pump },
    { id: "degisim", label: t("Değişim", "Changes"), Icon: Icon.trend },
    { id: "haberler", label: t("Haberler", "News"), Icon: Icon.news },
    { id: "hakkinda", label: t("Hakkında", "About"), Icon: Icon.info },
  ].filter((it) => it.id !== "haberler" || haberlerAcik);
  const N = items.length;
  const pct = 100 / N;
  const activeIndex = Math.max(0, items.findIndex((it) => it.id === tab));
  const camli = menuStil !== "klasik";
  const barRef = useRef(null);
  const [surukX, setSurukX] = useState(null);
  const [goK, setGoK] = useState({ k: null, n: 0 });
  const bas = useRef(null);
  const pillW = (r) => r.width / N - 8;
  const surukle = (e) => {
    if (!camli || !bas.current || bas.current.id !== e.pointerId) return;
    const el = barRef.current; if (!el) return;
    const r = el.getBoundingClientRect();
    if (!bas.current.kaydi && Math.abs(e.clientX - bas.current.x) < 6) return;
    bas.current.kaydi = true;
    const w = pillW(r);
    const x = Math.min(Math.max(e.clientX - r.left - w / 2, 4), r.width - 4 - w);
    setSurukX(x);
    const idx = Math.min(N - 1, Math.max(0, Math.floor((e.clientX - r.left) / (r.width / N))));
    if (items[idx].id !== tab) { try { navigator.vibrate && navigator.vibrate(6); } catch (_) {} setTab(items[idx].id); }
  };
  const birak = (e) => { if (bas.current && bas.current.id === e.pointerId) { bas.current = null; setSurukX(null); } };
  const kb = menuStil === "kabarcik", cz = menuStil === "cizgi", hp = menuStil === "hap";
  const koyu = false;
  const kbS = 40;
  const mrk = (m) => surukX != null
    ? `calc(${surukX}px + ${pct / 2}% - 4px - ${m}px)`
    : `calc(${activeIndex * pct}% + ${pct / 2}% - ${m}px)`;
  const pillPos = {
    position: "absolute", pointerEvents: "none",
    transition: surukX != null ? "transform .2s cubic-bezier(.34,1.4,.5,1)" : "left .44s cubic-bezier(.34,1.35,.5,1), transform .3s",
    ...(kb ? { top: 18 - kbS / 2, width: kbS, height: kbS, left: mrk(kbS / 2),
               transition: "left .44s cubic-bezier(.34,1.35,.5,1), transform .3s",
               transform: surukX != null ? "scale(1.14)" : "none" }
     : cz ? { top: 0, width: 30, height: 3, left: mrk(15), transform: surukX != null ? "scaleX(1.5)" : "none" }
     :      { top: 3, height: 48, width: `calc(${pct}% - 8px)`,
              left: surukX != null ? surukX : `calc(${activeIndex * pct}% + 4px)`,
              transform: surukX != null ? "scale(1.1,1.06)" : "none" })
  };
  const glow = `0 ${surukX != null ? 8 : 5}px ${surukX != null ? 20 : 14}px ${hexToRgba(accent, 0.45)}`;
  const pillVis =
    kb ? { display: "block", width: "100%", height: "100%", borderRadius: "50%",
      background: `radial-gradient(circle at 30% 22%,rgba(255,255,255,${koyu ? 0.35 : 0.8}),rgba(255,255,255,0) 58%),${hexToRgba(accent, koyu ? 0.3 : 0.2)}`,
      border: `1.5px solid ${hexToRgba(accent, 0.6)}`, boxSizing: "border-box",
      boxShadow: `inset 0 1px 0 rgba(255,255,255,${koyu ? 0.45 : 0.95}),inset 0 -2px 4px ${hexToRgba(accent, 0.25)},0 ${surukX != null ? 8 : 4}px ${surukX != null ? 18 : 10}px ${hexToRgba(accent, 0.4)}`,
      backdropFilter: "blur(5px) saturate(1.7)", WebkitBackdropFilter: "blur(5px) saturate(1.7)",
      transition: "background .35s, border-color .35s, box-shadow .35s" }
    : cz ? { display: "block", width: "100%", height: "100%", borderRadius: "0 0 4px 4px",
      background: accent, boxShadow: `0 3px 10px ${hexToRgba(accent, 0.55)}` }
    : hp ? { display: "block", width: "100%", height: "100%", borderRadius: 14,
      background: `linear-gradient(180deg,rgba(255,255,255,.36),rgba(255,255,255,0) 54%),${accent}`,
      boxShadow: `inset 0 1px 0 rgba(255,255,255,.7),${glow}` }
    : { display: "block", width: "100%", height: "100%", borderRadius: 14,
      background: `linear-gradient(180deg,rgba(255,255,255,${koyu ? 0.22 : 0.75}),rgba(255,255,255,${koyu ? 0.04 : 0.15})),${hexToRgba(accent, koyu ? 0.26 : 0.15)}`,
      boxShadow: `inset 0 1px 0 rgba(255,255,255,${koyu ? 0.4 : 0.95}),inset 0 -1px 0 rgba(255,255,255,${koyu ? 0.1 : 0.45}),0 ${surukX != null ? 8 : 5}px ${surukX != null ? 18 : 12}px rgba(0,0,0,${koyu ? 0.35 : 0.13})`,
      backdropFilter: "blur(6px) saturate(1.6)", WebkitBackdropFilter: "blur(6px) saturate(1.6)" };
  return (
    <div className="tab-bar" ref={barRef} style={{ touchAction: camli ? "none" : undefined }}
         onPointerMove={surukle} onPointerUp={birak} onPointerCancel={birak}>
      {camli
        ? <span aria-hidden="true" style={pillPos}>
            <span key={tab} className={kb ? "" : "hh-pil"} style={pillVis} />
          </span>
        : <div style={{ position: "absolute", top: 0, height: 2, borderRadius: 9999,
                        left: `${activeIndex * pct}%`, width: `${pct}%`, background: accent,
                        transition: "all .3s ease-out" }} />}
      {items.map((it) => (
        <button key={it.id} className={"tab-btn" + (tab === it.id ? " active" : "")}
          onPointerDown={(e) => {
            if (camli) bas.current = { id: e.pointerId, x: e.clientX, kaydi: false };
            setGoK((g) => ({ k: it.id, n: g.n + 1 }));
            setTab(it.id); // animasyon için span yeniden oluştuğundan sekme dokunma anında değişir
          }}
          onClick={(e) => { if (e.detail === 0) setTab(it.id); }} /* klavye/erişilebilirlik */
          style={{ margin: "0 4px", position: "relative", zIndex: 1,
                   color: tab === it.id ? (hp && camli ? "#fff" : accent) : undefined,
                   touchAction: camli ? "none" : "manipulation" }}>
          <span
            key={hareket && goK.k === it.id ? "g" + goK.n : "s"}
            className={"hh-ic" + (hareket ? " hh-" + hareket : "") + (hareket && goK.k === it.id ? " hh-go" : "") + (tab === it.id ? " hh-on" : "")}>
            <span className="hh-g"><it.Icon /></span>
            <span>{it.label}</span>
          </span>
        </button>
      ))}
      <div className="home-indicator" />
    </div>
  );
}

function Toast({ message }) {
  return message ? <div className="toast">{message}</div> : null;
}

const TAB_TITLES = { sehirler: t("Şehirler", "Cities"), degisim: t("Değişim", "Changes"), haberler: t("Haberler", "News"), hakkinda: t("Hakkında", "About") };
const SUB_TITLES = { kaynak: t("Veri Kaynağı", "Data Source"), lisans: t("Açık Kaynak Lisansları", "Open Source Licenses") };

/* ---------- ana uygulama ---------- */
function App() {
  // index.html'deki <head> script'i window.Capacitor'ı sayfa ilk yuklenirken (React
  // paketi daha calismadan) kontrol ediyor; Capacitor bridge o an henuz hazir
  // olmayabiliyor ve html.native sinifi hic eklenmeyebiliyor (status bar/ust kenar
  // rengi uyusmazligi buradan geliyordu). Burada, modul zaten import edilmis olan
  // ve guvenilir calisan Capacitor.isNativePlatform() ile ayni sinifi garantiye aliyoruz.
  useEffect(() => {
    try {
      if (Capacitor.isNativePlatform()) document.documentElement.classList.add("native");
    } catch (e) {}
  }, []);
  const [tab, setTab] = useState("sehirler");
  const [selectedIl, setSelectedIl] = useState("Ankara");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedDistrict, setSelectedDistrict] = useState(null);
  const [favorites, setFavorites] = useState(new Set());
  const [totemMode, setTotemMode] = useState("today");
  const [fuelFilter, setFuelFilter] = useState("motorin");
  const [aboutSub, setAboutSub] = useState(null);
  const [theme, setTheme] = useState("saha");
  const [mod, setMod] = useState("sistem"); // acik | koyu | sistem
  const [sistemKoyu, setSistemKoyu] = useState(() => { try { return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches); } catch (e) { return false; } });
  useEffect(() => {
    let mq; try { mq = window.matchMedia("(prefers-color-scheme: dark)"); } catch (e) { return; }
    if (!mq) return;
    const f = (e) => setSistemKoyu(!!e.matches);
    if (mq.addEventListener) mq.addEventListener("change", f); else if (mq.addListener) mq.addListener(f);
    return () => { if (mq.removeEventListener) mq.removeEventListener("change", f); else if (mq.removeListener) mq.removeListener(f); };
  }, []);
  const koyu = mod === "koyu" || (mod === "sistem" && sistemKoyu);
  const [accent, setAccent] = useState("terrakota");
  const [hareket, setHareket] = useState("yay"); // alt sekme ikon hareketi
  const [menuStil, setMenuStil] = useState("cam"); // alt menü kayan gösterge stili
  const [ozelRenk, setOzelRenk] = useState(null); // serbest paletten seçilen vurgu rengi (accent === "ozel")
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [dilPickerOpen, setDilPickerOpen] = useState(false);
  const [yaziStili, setYaziStili] = useState("klasik"); // klasik | site
  const [yaziStiliPickerOpen, setYaziStiliPickerOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimer = useRef(null);
  const scrollRef = useRef(null);
  const prefsTimer = useRef(null);

  const [districts, setDistricts] = useState([]);
  const [fiyatDurum, setFiyatDurum] = useState("yukleniyor"); // yukleniyor | hazir | hata
  const [fiyatGuncelleme, setFiyatGuncelleme] = useState(null);
  const [cevrimdisi, setCevrimdisi] = useState(false); // internet yok → son kaydedilen veri gösteriliyor
  const [ayarlar, setAyarlar] = useState(VARSAYILAN_AYARLAR);
  const [ulusalBugun, setUlusalBugun] = useState(null); // fiyatlar.json'daki "ulusal" alanından — yoksa il/ilçe ortalamasına düşülür
  const [piyasa, setPiyasa] = useState(null); // piyasa.json'dan Brent + dolar; yoksa panel gösterilmez
  const districtsMap = useMemo(() => Object.fromEntries(districts.map((d) => [d.id, d])), [districts]);

  const loadFiyatlar = useCallback(async () => {
    setFiyatDurum("yukleniyor");
    try {
      const { districts: list, guncelleme, ulusal, cevrimdisi: cd } = await fetchFiyatlar(true);
      setCevrimdisi(cd);
      setDistricts(list);
      setFiyatGuncelleme(guncelleme);
      if (ulusal) setUlusalBugun(ulusal); // yoksa mevcut il/ilçe ortalamasına düşülür (aşağıda)
      setFiyatDurum("hazir");
    } catch (e) {
      console.error(e);
      setFiyatDurum("hata");
    }
  }, []);

  useEffect(() => { loadFiyatlar(); }, [loadFiyatlar]);

  // ayarlar.json yoksa ya da okunamazsa her şey açık kalır
  useEffect(() => {
    veriGetir(AYAR_JSON_URL, "ayarlar").then(({ data }) => setAyarlar({ ...VARSAYILAN_AYARLAR, ...data })).catch(() => {});
  }, []);
  // piyasa.json yoksa/okunamazsa panel hiç gösterilmez (sessizce) — başka bir şeyi bozmaz
  useEffect(() => {
    veriGetir(PIYASA_JSON_URL, "piyasa").then(({ data }) => {
      if (data && data.brent && data.usdTry) {
        setPiyasa({
          brent: data.brent,
          usdTry: data.usdTry,
          brentYon: trendYonu(data.brentSayi, data.brentOncekiSayi),
          usdTryYon: trendYonu(data.usdTrySayi, data.usdTryOncekiSayi),
          brent7Yuzde: yuzdeDegisim(data.brentSayi, data.brent7GunSayi),
          usdTry7Yuzde: yuzdeDegisim(data.usdTrySayi, data.usdTry7GunSayi),
        });
      }
    }).catch(() => {});
  }, []);
  const haberlerAcik = HABERLER_OZELLIGI && ayarlar.haberlerAcik !== false;
  const beklentiAcik = BEKLENTI_OZELLIGI && ayarlar.beklentiAcik !== false;
  const kapaliKaynaklar = Array.isArray(ayarlar.kapaliKaynaklar) ? ayarlar.kapaliKaynaklar : [];
  useEffect(() => { if (!haberlerAcik && tab === "haberler") setTab("sehirler"); }, [haberlerAcik, tab]);
  useEffect(() => {
    (async () => {
      try {
        const r = await window.storage.get("sekmeAnim", false);
        if (r?.value) {
          const p = JSON.parse(r.value);
          if (HAREKETLER.some((x) => x[0] === p.hareket)) setHareket(p.hareket);
          if (MENU_STILLERI.some((x) => x[0] === p.menuStil)) setMenuStil(p.menuStil);
          if (["acik", "koyu", "sistem"].includes(p.mod)) setMod(p.mod);
        }
      } catch (e) {}
    })();
  }, []);
  // iPhone tarzı: panel tutamacından / başlığından aşağı sürükleyince kapanır
  useEffect(() => {
    let st = null;
    const down = (e) => {
      const el = e.target.closest && e.target.closest(".sheet-grabber, .sheet-header");
      if (!el || (e.target.closest && e.target.closest("button"))) return;
      const sheet = el.closest(".sheet"); const ov = el.closest(".sheet-overlay");
      if (!sheet || !ov || !ov.classList.contains("open")) return;
      st = { sheet, ov, y: e.clientY, t: performance.now(), dy: 0, id: e.pointerId };
      sheet.style.transition = "none";
    };
    const move = (e) => {
      if (!st || e.pointerId !== st.id) return;
      st.dy = Math.max(0, e.clientY - st.y);
      st.sheet.style.transform = "translate3d(0," + st.dy + "px,0)";
      st.ov.style.background = "rgba(0,0,0," + (0.4 * Math.max(0, 1 - st.dy / 500)).toFixed(3) + ")";
    };
    const up = (e) => {
      if (!st || e.pointerId !== st.id) return;
      const { sheet, ov, dy, t } = st; st = null;
      const v = dy / Math.max(1, performance.now() - t); // px/ms
      sheet.style.transition = "";
      const temizle = () => { sheet.style.transform = ""; ov.style.background = ""; };
      if (dy > 110 || (dy > 30 && v > 0.6)) { ov.click(); requestAnimationFrame(() => requestAnimationFrame(temizle)); }
      else temizle();
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", up); };
  }, []);
  const modRef = useRef("sistem");
  useEffect(() => { modRef.current = mod; }, [mod]);
  const sekmeAnimKaydet = useCallback((h, m) => {
    setHareket(h); setMenuStil(m);
    try { window.storage.set("sekmeAnim", JSON.stringify({ hareket: h, menuStil: m, mod: modRef.current }), false); } catch (e) {}
  }, []);
  const modDegistir = useCallback((yeni) => {
    setMod(yeni); modRef.current = yeni;
    try { window.storage.set("sekmeAnim", JSON.stringify({ hareket, menuStil, mod: yeni }), false); } catch (e) {}
  }, [hareket, menuStil]);

  const [haberler, setHaberler] = useState([]);
  const [haberDurum, setHaberDurum] = useState("yukleniyor"); // yukleniyor | hazir | hata
  const [haberGuncelleme, setHaberGuncelleme] = useState(null);
  const [haberKaynaklar, setHaberKaynaklar] = useState([]);
  const [beklenti, setBeklenti] = useState(null); // "Sonraki Değişim" — haberlerden çıkarılan gerçek zam/indirim tahmini

  const loadHaberler = useCallback(async () => {
    setHaberDurum("yukleniyor");
    try {
      const { haberler: list, guncelleme, kaynaklar, beklenti: b } = await fetchHaberler(true);
      setHaberler(list);
      setHaberGuncelleme(guncelleme);
      setHaberKaynaklar(kaynaklar);
      setBeklenti(b);
      setHaberDurum("hazir");
    } catch (e) {
      console.error(e);
      setHaberDurum("hata");
    }
  }, []);

  useEffect(() => { loadHaberler(); }, [loadHaberler]);

  const showToast = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2200);
  }, []);

  // Elle yenile: fiyat + haber dosyasını GitHub'dan hemen çeker (ekranı spinner'a çevirmeden)
  const [yenileniyor, setYenileniyor] = useState(false);
  const yenile = useCallback(async () => {
    if (yenileniyor) return;
    setYenileniyor(true);
    try {
      const [f, h] = await Promise.all([fetchFiyatlar(true), fetchHaberler(true)]);
      sonCekim.current = Date.now();
      setCevrimdisi(f.cevrimdisi);
      setDistricts(f.districts);
      setFiyatGuncelleme(f.guncelleme);
      if (f.ulusal) setUlusalBugun(f.ulusal);
      setFiyatDurum("hazir");
      setHaberler(h.haberler);
      setHaberGuncelleme(h.guncelleme);
      setHaberKaynaklar(h.kaynaklar);
      setBeklenti(h.beklenti);
      setHaberDurum("hazir");
      showToast(f.cevrimdisi ? t("İnternet yok, kayıtlı veri gösteriliyor", "No internet — showing saved data") : t("Güncellendi", "Updated"));
    } catch (e) {
      console.error(e);
      showToast(t("Yenilenemedi, tekrar dene", "Couldn't refresh, try again"));
    }
    setYenileniyor(false);
  }, [yenileniyor, showToast]);

  // Uygulama arka plandan öne gelince (iPhone'da uygulama kapanmadan açılır) veriyi sessizce tazele
  const sonCekim = useRef(Date.now());
  const sessizYenile = useCallback(async () => {
    try {
      const [f, h] = await Promise.all([fetchFiyatlar(true), fetchHaberler(true)]);
      sonCekim.current = Date.now();
      setCevrimdisi(f.cevrimdisi); setDistricts(f.districts); setFiyatGuncelleme(f.guncelleme);
      if (f.ulusal) setUlusalBugun(f.ulusal);
      setFiyatDurum("hazir");
      setHaberler(h.haberler); setHaberGuncelleme(h.guncelleme); setHaberKaynaklar(h.kaynaklar); setBeklenti(h.beklenti);
      setHaberDurum("hazir");
    } catch (e) { /* sessiz: eldeki veri kalır */ }
  }, []);
  useEffect(() => {
    const f = () => { if (document.visibilityState === "visible" && Date.now() - sonCekim.current > 60000) sessizYenile(); };
    document.addEventListener("visibilitychange", f);
    window.addEventListener("focus", f);
    const iv = setInterval(f, 5 * 60000);
    return () => { document.removeEventListener("visibilitychange", f); window.removeEventListener("focus", f); clearInterval(iv); };
  }, [sessizYenile]);

  useEffect(() => {
    (async () => {
      try {
        const favRes = await window.storage.get("favorites", false);
        if (favRes?.value) setFavorites(new Set(JSON.parse(favRes.value)));
      } catch (e) {}
      // Tema/vurgu rengi tercihi tek bir "prefs" anahtarında birlikte tutulur
      // (art arda değişikliklerde ayrı ayrı kayıt isteği göndermemek için).
      let loadedFromPrefs = false;
      try {
        const prefsRes = await window.storage.get("prefs", false);
        if (prefsRes?.value) {
          const p = JSON.parse(prefsRes.value);
          if (p.theme && THEMES[p.theme]) setTheme(p.theme);
          if (p.accent === "ozel" && HEX_GECERLI.test(p.ozelRenk || "")) { setAccent("ozel"); setOzelRenk(p.ozelRenk); }
          else if (p.accent && ACCENTS[p.accent]) setAccent(p.accent);
          if (p.yaziStili === "site" || p.yaziStili === "klasik") setYaziStili(p.yaziStili);
          loadedFromPrefs = true;
        }
      } catch (e) {}
      // Geriye dönük uyumluluk: daha önce ayrı anahtarlarda kaydedilmiş tercihler varsa oku.
      if (!loadedFromPrefs) {
        try {
          const themeRes = await window.storage.get("theme", false);
          if (themeRes?.value && THEMES[JSON.parse(themeRes.value)]) setTheme(JSON.parse(themeRes.value));
        } catch (e) {}
        try {
          const accentRes = await window.storage.get("accent", false);
          if (accentRes?.value && ACCENTS[JSON.parse(accentRes.value)]) setAccent(JSON.parse(accentRes.value));
        } catch (e) {}
      }
      setReady(true);
    })();
  }, []);

  const persistFavorites = useCallback(async (set) => {
    try { await window.storage.set("favorites", JSON.stringify([...set]), false); }
    catch (e) { console.error(e); showToast(t("Favoriler kaydedilemedi", "Couldn't save favorites")); }
  }, [showToast]);
  const persistPrefs = useCallback((next) => {
    // Art arda hızlı değişikliklerde her dokunuşta ayrı kayıt isteği göndermemek için
    // geciktiriyoruz; sadece son değer, kısa bir duraklamadan sonra bir kez kaydedilir.
    clearTimeout(prefsTimer.current);
    prefsTimer.current = setTimeout(async () => {
      try {
        await window.storage.set("prefs", JSON.stringify(next), false);
      } catch (e) {
        console.error(e);
        // Geçici bir sınırlama olabileceğinden kısa bir bekleme sonrası bir kez daha dene.
        // Kullanıcıya hata gösterilmiyor; tercih arayüzde zaten uygulanmış durumda.
        setTimeout(async () => {
          try { await window.storage.set("prefs", JSON.stringify(next), false); }
          catch (e2) { console.error(e2); }
        }, 1200);
      }
    }, 450);
  }, []);
  const changeTheme = useCallback((key) => {
    setTheme(key);
    persistPrefs({ theme: key, accent, ozelRenk, yaziStili });
  }, [persistPrefs, accent, ozelRenk, yaziStili]);
  const changeAccent = useCallback((key) => {
    setAccent(key);
    persistPrefs({ theme, accent: key, ozelRenk, yaziStili });
  }, [persistPrefs, theme, ozelRenk, yaziStili]);
  const changeOzelRenk = useCallback((hex) => {
    setOzelRenk(hex);
    setAccent("ozel");
    persistPrefs({ theme, accent: "ozel", ozelRenk: hex, yaziStili });
  }, [persistPrefs, theme, yaziStili]);
  const changeYaziStili = useCallback((key) => {
    setYaziStili(key);
    persistPrefs({ theme, accent, ozelRenk, yaziStili: key });
  }, [persistPrefs, theme, accent, ozelRenk]);

  const toggleFav = useCallback((id) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      persistFavorites(next);
      return next;
    });
  }, [persistFavorites]);

  const openDistrict = (d) => setSelectedDistrict(d);

  // Puan Ver: mağaza yorum sayfası. Mağaza adresleri yayın sonrası buraya yazılır.
  const handleRate = () => {
    const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    const url = ios ? STORE_URL_IOS : STORE_URL_ANDROID;
    if (url) window.open(ios ? url + "?action=write-review" : url, "_blank", "noopener");
    else showToast(t("Mağaza sayfası yayınlanınca burada açılacak.", "The store page will open here once the app is published."));
  };

  // Geri bildirim: üçüncü taraf form yok, doğrudan destek e-postasına
  const handleFeedback = () => {
    window.location.href = "mailto:" + DESTEK_EPOSTA + "?subject=" + encodeURIComponent(t("Yakıt Nabzı geri bildirimi", "Fuel Pulse feedback"));
  };

  const handleShare = async () => {
    const text = t("Yakıt Nabzı — Türkiye geneli akaryakıt fiyat değişim takipçisi", "Fuel Pulse — fuel price change tracker for all of Turkey");
    try {
      if (navigator.share) {
        await navigator.share({ title: t("Yakıt Nabzı", "Fuel Pulse"), text });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        showToast(t("Panoya kopyalandı", "Copied to clipboard"));
      } else {
        showToast(t("Paylaşım bu tarayıcıda desteklenmiyor", "Sharing isn't supported in this browser"));
      }
    } catch (e) { /* kullanıcı paylaşımı iptal etmiş olabilir */ }
  };

  let body;
  if (tab === "sehirler" || tab === "degisim") {
    if (fiyatDurum === "yukleniyor") {
      body = (
        <div className="fiyat-durum">
          <div className="fiyat-durum-spinner" />
          <div className="fiyat-durum-text">{t("Güncel fiyatlar yükleniyor…", "Loading current prices…")}</div>
        </div>
      );
    } else if (fiyatDurum === "hata") {
      body = (
        <div className="fiyat-durum">
          <div className="fiyat-durum-text">{t("Fiyatlar yüklenemedi. İnternet bağlantınızı kontrol edin.", "Couldn't load prices. Check your internet connection.")}</div>
          <button className="ios-btn" onClick={loadFiyatlar}>{t("Tekrar dene", "Try again")}</button>
        </div>
      );
    } else if (tab === "sehirler") {
      body = (
        <>
          <VeriDurumu guncelleme={fiyatGuncelleme} cevrimdisi={cevrimdisi} />
          <SehirlerView allDistricts={districts} selectedIl={selectedIl} setPickerOpen={setPickerOpen} favorites={favorites} toggleFav={toggleFav} onOpenDistrict={(d) => setSelectedDistrict(d)} />
        </>
      );
    } else {
      body = (
        <>
        {haberGuncelleme && !isNaN(new Date(haberGuncelleme)) && <div className="veri-durum">{t("Haberler son güncelleme:", "News last updated:")} {fmtHaberTarih(haberGuncelleme)}</div>}
        <DegisimView
          districts={districts}
          totemMode={totemMode} setTotemMode={setTotemMode}
          fuelFilter={fuelFilter} setFuelFilter={setFuelFilter}
          favorites={favorites} districtsMap={districtsMap} toggleFav={toggleFav}
          onOpenDistrict={openDistrict}
          ulusalBugun={ulusalBugun}
          beklenti={beklentiAcik ? beklentiKaynakFiltre(beklenti, kapaliKaynaklar) : null}
          piyasa={piyasa}
        />
        </>
      );
    }
  } else if (tab === "haberler") {
    if (haberDurum === "yukleniyor") {
      body = (
        <div className="fiyat-durum">
          <div className="fiyat-durum-spinner" />
          <div className="fiyat-durum-text">{t("Haberler yükleniyor…", "Loading news…")}</div>
        </div>
      );
    } else if (haberDurum === "hata") {
      body = (
        <div className="fiyat-durum">
          <div className="fiyat-durum-text">{t("Haberler yüklenemedi. İnternet bağlantınızı kontrol edin.", "Couldn't load news. Check your internet connection.")}</div>
          <button className="ios-btn" onClick={loadHaberler}>{t("Tekrar dene", "Try again")}</button>
        </div>
      );
    } else {
      body = <HaberlerView haberler={haberler.filter((h) => !kapaliKaynaklar.includes(h.kaynak))} guncelleme={haberGuncelleme} />;
    }
  } else {
    body = aboutSub ? (
      <div className="push-in">{aboutSub === "lisans" ? <LisansContent /> : <KaynakContent />}</div>
    ) : (
      <HakkindaView onOpenSub={setAboutSub} onRate={handleRate} onFeedback={handleFeedback} onShare={handleShare} showToast={showToast} theme={theme} onOpenTheme={() => setThemePickerOpen(true)} onOpenDil={() => setDilPickerOpen(true)} yaziStili={yaziStili} onOpenYaziStili={() => setYaziStiliPickerOpen(true)} />
    );
  }

  const showBack = tab === "hakkinda" && aboutSub;
  const backLabel = t("Hakkında", "About");
  const backAction = () => setAboutSub(null);
  const titleText = tab === "hakkinda" && aboutSub ? SUB_TITLES[aboutSub] : TAB_TITLES[tab];
  const aksanHam = accentHex(accent, ozelRenk);
  const aksanParlak = (() => { const h = aksanHam.replace("#", ""); const n = h.length === 3 ? h.split("").map((c) => c + c).join("") : h; const r = parseInt(n.slice(0, 2), 16), g = parseInt(n.slice(2, 4), 16), b = parseInt(n.slice(4, 6), 16); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; })();
  const aksanEff = koyu && aksanParlak < 0.35 ? "#F2F2F7" : aksanHam; // koyuda çok koyu vurgu görünmez olur
  const aksanYazi = (() => { const h = String(aksanEff).replace("#", ""); const n = h.length === 3 ? h.split("").map((c) => c + c).join("") : h; const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; const L = 0.2126 * lin(parseInt(n.slice(0, 2), 16)) + 0.7152 * lin(parseInt(n.slice(2, 4), 16)) + 0.0722 * lin(parseInt(n.slice(4, 6), 16)); return L > 0.4 ? "#14161C" : "#fff"; })(); // vurgu zemini üstündeki yazı/ikon: açık zeminde koyu, koyuda beyaz
  const themeVars = { ...THEMES[theme].vars, ...(koyu ? THEMES[theme].dark : {}), "--aksan": aksanEff, "--aksan-yazi": aksanYazi, "--ikon-a": THEMES[theme].vars["--motorin"], "--ikon-b": THEMES[theme].vars["--lpg"], "--ikon-c": THEMES[theme].vars["--benzin"] }; // uygulama simgesi koyu modda da aynı renklerde kalır
  useEffect(() => {
    try {
      const bg = koyu ? (THEMES[theme].dark["--dis"] || "#000") : (THEMES[theme].vars["--dis"] || "#DCD3B8");
      document.documentElement.style.background = bg; document.body.style.background = bg;
      document.documentElement.style.colorScheme = koyu ? "dark" : "light";
      // iOS'ta durum çubuğunun altındaki şerit, webview'in kendi CSS'inin kapsamadığı
      // native katmandan geliyor; o yüzden rengi orada da tema değişince güncelliyoruz.
      if (Capacitor.isNativePlatform() && /^#?[0-9a-fA-F]{6}$/.test(bg)) {
        Capacitor.Plugins?.ThemeBridge?.setBackgroundColor?.({ color: bg }).catch(() => {});
      }
    } catch (e) {}
  }, [koyu, theme]);

  return (
    <div className="app-root" style={themeVars} data-theme={theme} data-mod={koyu ? "koyu" : "acik"} data-yazi-stili={yaziStili}>
      <style>{`
        /* Yazı tipleri pakete GÖMÜLÜ (SIL OFL 1.1; Google'a istek yok): Manrope, Space Grotesk, JetBrains Mono, Sora, Oswald, Fraunces, Anton, DM Serif Display */
@font-face{font-family:'Manrope';font-style:normal;font-display:swap;font-weight:200 800;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+011E,U+011F,U+0130,U+0131,U+015E,U+015F,U+20BA;}
@font-face{font-family:'Manrope';font-style:normal;font-display:swap;font-weight:200 800;src:url(data:font/woff2;base64,d09GMgABAAAAAGEEABMAAAAA8egAAGCUAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGlAb1Vwckwo/SFZBUosuBmA/U1RBVIECAIRmL2oRCAqBrRiBil0LhDIAMIGXUgE2AiQDiGAEIAWHJgeKVwwHGyrdJapbsyO6W1VRAyCkmYjcDlGobB7ODOZxCMLdIvv/M5IOGdu4bQBmptaC5Cw3Zs/B24Wc3UejP90jo4xEJ5+mL/pCijoTBwmGLDIUXTjoFu5sGgiWh5SZ4XskoeA6g+tCYUQnLgcljNh0f2nfNxg8GVT06PO6JmtJp2lI0E+iP+eQObd50DSNzKChwFooKPopSntFwrM4C87KVzoD3MmxCDlyQjzPr+nPufe+93aXXVhg0WwIUYg6TRaa0NTyqSU0JSoVJ76PiFY9VifmJJ84cadO1SnLw9d+9Z7b3Q9m5kMISM6GWaLwsX33b0ClUp40sYoi4cI2wiC8/+F/W//7HA54RETUIx4RERHJkBAVv6EdCB2ynzn2M/pMMdYts5/9HZ9gt/n+uz/n7/01jstbvsZpfPZ9jeOYOQ3X/DKGSkhGhkSHAzz8f27VLcAwOdkhc2ykHcxIv3qUBVm6RKSrSwyLTEljSSOtZaKHjX/7mSf/7X6FGD5Dzi4MwTY7nJgzehNBzJiIYgMqNhJHDFHEAhRMjMbuxW/ac1iLcuHCWqUuXORn+Tn4svm7nZl+F5oU6xEKZ65BaPH45/2DnfuzjKKoBSVB2AKMMNAM24o04PShbtjAPE5fqtk4YfvxGwnJ8KX1LenDnCnzj272Gdoxlzd3Xt8XR8fi5vbmstxOQowpTREpItLIRcSIKaVxRcpRxFGKlHJILe75ep2Dh69d76e9kLV6RHVDY6QdI3CH/r5LLOUcP36unPn7szAvsCmjah2g0HecPcQcwU/GJDYrVB1JImGq6g/8/OmqUdVVOIQjXzbVxCO/RlcYUGU55OmvT1eSCxK1XpBjH3Pzz8ueuy9UJQlR8zebREU2inU2U4Rc/gnxYToUNoe6CFKTpG5ce9Pj3S5TBTKVn7+mncEKuHxUpvsEa62oF1f5//uqWfsuIXhAOgGO0FSc4wOf7yw7l5Nap1jUuXv/PfwMgB9hJAQFCCJGAESNP0DqnA9QsAHy4wuElGcyNXSKlGN6AMQZKNmgSIccqxQ2hNSmUOtsUU05Rentttw2pNPv1v2W1Wa/d6rYSbop2YsVobx39fudg2HVdyd5SV2TIG4ZBcaPX0vtzb0QvSIo4F+hdnKu6i6uVbUVLkA/k01JbS4l2AKjBZTXqkpQAVVCVWXZWFZWl4haOctWV8qvRdgogbTHHv/UoVBsFEGCUJF8j9SfjEIjozxWY48/1z8zKdhYB49s1NBj9P++eg5rOYNb9O+macheZRsOWRxxRIL4fdW/vofst/eG2OeH/ehH7xFNgjkJ55wXHONA6pA5c4Atn1baX8uZTYQjOTLB+iwILVpKEgGdKJAJgiR8x6BKEhAIPf8lTqjvszvcPi4hSddVlN3MVARcvMv4UFIAq4+ezjN/5G6jxvxJK02H+WAAYM12E9caDpOBxEow0J+laDYHuKBhE8lA1qQn+8EDKIkeVofwLXBezMYB3EmvSoKQSGjh58bexG4LM9orxlA+KoIlKF0OUBE1yPVfIyY3MZKjdFle30lAxXN1+6no/PJ/oeImxsJU/UGx2EQPsa7MwZ1nI7Y4JvvHOHyZr2+DBOrSNDFcSNmOkGZbryqq4xz65thY7cc3G+SCVIxN0+vn09cx/ugmNsZpJdkja11OXfe6xUN9BGe9sk/TO1TTzcOnriWRFiXFYwIU+wA6kHioq9ENsYGHLwDWXJOnZ2DQU0rzjCapSk/kniR/ZmKXqllkdCsd5yYM7bM7NuxF2dWXgCmLl7xpNkhMFzd9Hb0xdTchBLuCSSkydZzKOTITinW0t55f7hbFcmETa0BzVHHIokp9ClImst285sIDBOQ2LRRxbKkLgw6hjmw17aGZbpbBDj2oSfp1uqrlVIVw44ucX+7SXFus6IpBNsVccdbGFGAJIFtXpLmJfJGvxlsefnxc01NUpBuSVQ1ZpUphJ0/qzMJW5xQIMX6LQZ8iT0eXRPqA4usLfawlYGLnIGXNirtFwAWex2JXobQ0ybYdukN+j869qdgSslOYMJhrEihot8g+xgeGPxI/BRkEqrtuUfMjBP9Owu3moCaEmf/9/yLSkkvyfDPXEav4kJjarH5+y8VeiA/t4WoRLUFLiUa0T2QLWwIVYSFUxY+dwxh+j6PNBnASRakoNbRL6O+Bq/XpN9Fz8CMcg6FmqE5qb9rlFFmOWStPavnsPKLPzTlij0mvkXG3/mYxYJNKFfWKE8Ll+e6RC32bYnN1jdZ5jG07xFX0hEo8kexTeiZLi0PCsiZv3khz6VoaIFux+9xmsFJF5sGdZLfD7neZT/rELfWtH0z2U1/TgbcDrBaJiIMfCXBE9aT0IbyMODCL3xQfKLFqwWYaWoBVpLQClTZM1vZJCdrpxNFZF0FdGzdeN9159XDT9FTAdqNr6aOQuImN9XPFzW7jczvr6c8U/3MzFRnAYyBzFTPsXtdjkPskKnEtg40iRjPRGDYxls2NY6rxTDLxSfVN8hDtYY+I82jjhjzmCX5PutlKTVbPVKuX4CcZq62RY611GtkJNrKb6fYww16m28cM+5nuADNUMd1BZjjEdIctI1NosG8DX6nR1DdgU9+yoe+ofM9kPzDLT317KQWEh+bNzoQ+PvHi+k4QEK+xBMkMoh4kylWfTJblNtFILqU5jZZhw9z51mAzbZim7dm+DCI92EjCPp9WkMdp++grTqEEawkbOSqjAXUDP6qnbQybG8sWxjHFeKaawKCJlp01CPxIQkCa1oI5drO+Pcyy1+rnBVmojyzURxbqIwshC+UiGIe0/IQfIVbpA+7cGs/f8Am3Ud76297q397/NC7DRQ15Tp2e7Bp23lMt4J5xGvo+7/ugb6d+0A8jS4YJYOszNs25bDctnsg53JvWc5U9bN20uq1OS2QdMfiG2CfG5NWrdhmQW7Khb8BhAKESS1BYT6KqcQ04BElIUKIiM8fJz+5HS9FRTAnLoNpdJKlav9U22+2w0y677fFG1jb5rve87wMf+sjH0nziCz/7RToVQgZSJso+GvTpZ4jHnriZWvX8AoLCIpq1aNWux7jzxGJcPgfQt1XoJv30N9gQQw0z3AgjjTLW+Lr6f7M1+bZ3LKlwbwpyDS1K0AyLzeHhreGYuQPn6XbmO/mulKLJpvZ5ix+RTxrUtf9PW2fnGOMDxTZieoI8N+ilt0jyQcG/zuFiIiTyQ+hZ8FRSKo001kRTzeTI1Vyr2jZmddblhhjevx9v4/MwXR4R+Q5W/SDo9CtIgYxcnHiTTDbliOiW0Upmt06zENsBglFACOS6VJSgGRabw8P7NBw716B2jVG6mdId8qjrydwybqEvrGHOm/5ohNcoYydLy8RzrVWoXwbB7D7Pec5znvOc5xoYdToaDtmm4nSwELqYnnFmc1/97OKSMBOAKKB5bUE9wdEv+3zaNlaB+CggCBJzFNAMi83h4a2zgczrvl9I6XNHF2MnAebDC+o2IpEEvwQd5VXGv1sMyCQk/HERkwF8UYAPBAAU0gyLzeHhNQ95JXwF0j7PdRHfRmFrxLNPLiibkPBfCIDGnm67CO3VdMW8ce4KIy5bdVfvDhRiqdBnrl7Mnt9WhdWUQNDQl2P/2NA/2S9Irw9c2As4ipl9gsPARMUOhd/FGfesor2AamlG699FGQrrPNxQnhWaKMpzTT6MRQVcAVqCRDK2NMNic3h4r8OAakG11XMZXHSgWIllKHqGeSMghlJlTFnNMIO7bEPb7fCCnXax5IRHJoOpfd5Cl0i6G9Q9S2KfAw46vA2eaAl0Q19acwFdVD3pc+ihhAp6Dsh9mlEtzbDYHB7e4zDqd15o51IAAL7t276NhoZ08SQwSZAq6XaOBTRQnp45hRUdoqChTcLflacouT2ODafGbFnCiml4WutI+ytiIn+i237IzQzHUnYw4DAk7STxImon5SGEmxFj1k96TWZDKfp+Xj5xhtROaju1lW+an2bbgcam6tv914pUDtpvJ0cGGr827TOAYqyLhKBs5KRKgbxFNsRI2Yf/FsryAfsLnYD2w6TR8QGEcOBgAwUCAAsYuAgDZ0sEQo9k+iYc56+wLudL5yObQYTQ6UdIE1SHSLAtiKqOvbR/Gx1KOq8qBx1y2BFHfeozlwmv3fbYa5/9Drjiqk88MrMFwtPy0TEZsh8R8AyPydw//ZUJflQryXb6v0q7iK53xlmyx0u21kabbSG9Vr8jGomF8zl3s65ardZb1uGeN3oQtozNMd+ZfnPBnDNNxuLb7nsYE2O4/oPl0P26S7fqD7RN13nf8W71Ps2SsQQojU6qXtWhzqkmVet5yfMsKkV58qWcl7fkoPKKgiBioHGKcrHQSCcDsUYgQaeyQKAv/c0ALVBsDwsJGAv4QcxvzC8MFiYXirhbJG1K8fkUxqiEwNFKJsot5CQiMSAs2d/2teGWYto0SYrIhiRMyR+ehfKGnSRcJUXNG4KJsKTd/wsUUt/85HY75M5NFss7/bd5gwkg0WEyrq+0U6rWEBIixNtmHJuNCoVU5ksRMFOLPajHVtaSmTTS5ijhR7VNYFu8Q7E+YgrVnHwPcY4YEHOtRHSJXtKEzWC3jflzg3OT/cXm+TAds0DAMb84WGx9mN8r2Aud0uTqGKDCxer9yf/MXP0m3x2KGiWFSGQEWIJ/4ody6d8W7zBUX5EN+hGp0kO4SWp0mSzTD/BZOaafl2nBGTEgsqyua4JCQlNfnr52gOfRTVmTWaAY7n0TiW6DUpkZRr6Ucu1JXJpV/YF0JPZXqk+zqHxUPEs1QNFtQBnWZ+bT8ta5RIptZONCj3n0vy5Uc7HyBm6k6tX/qmDNjRAZrqXy9OsRmD1uE3LFwDkXZcB84Ih+A8hFuUCE4LD+c/oNp9OboMHruib9mlPp5bbnX5UirRl4RYNIBhIQgtZvGKgxPeTgDU3fTeIxewmCEvG5WYRJvJO+CMPFvv2cNUwKDw6TxniQlAVsy4cjacDK0ZWuTl8m6VPvEU+jTMS+YamCfKaC95riFiml3G6yv30ZCZsPm2i3Y77y12Xs3Z7g07L2cuPPp7w8z5is1fmp+A42VtEqzOO0SLnWNcdKQ0Nils42ly4UaCEvlcVZFh9jokVYRA5FPwaEUG/MjQxXR0HD+L8wbDjwwAsf4uBHAPFIQBCJSEIyQkhBKtKQjgxkoh7CqI8sNEA2GqIRGqMJmqIZcpCL5miBlmiF1miDtmiH9uiAjuiEzuiCruiG7uiBnsjDDeiF3oggHwW4EX3QF4W4Cf1wM27BrbgNt6M//oci3IE7cRfuxj0YgIEoxr0YhPtQgsEYgqEYhuEYgZEYhdEYg7EYh/GYgImYhPvxAB7EQ3gYj+BRPIbH8QSeRCkmYwqmYhqmYwZmIgoXZZiF2ZiDuZiH+ViAhViExXgKT+MZPIvn8DxewIt4CS/jFbyK1/A63sCbeAtv4x0swVIsw3KswLt4D+/jA3yIj/AxyrESq7Aaa7AW67AeG7ARm7AZW7AV27AdFdiBnfg/KrELu7EHe7EP+3EAVTiIQziMIziKYziOEziJUziNMziLcziPC7iIS7iMK7iKa7iOanyCT/EZPscX+BJfoQZf4xt8i+/wPX7Aj/gJP+MX/Irf8Dv+wJ/4C3/jH/yLWvyHOsQQSCAFqUhDBmREJmRGVsga2SD7kP3IAeQgclhyeHJEcmRyVHJ0ckxybAJ1IwL8kZ4QAC+ujy3ST8m4xzwvb9oik7yown3ROSV6mKvGvXKcFnraOE9YIVe/pQlftMR+1zL2u3OCmTZM8bgRuimc+xDDzFDhvuoDFY6YoSY0+Pth8cjXFXhamRk46QaLTRKdPuhEx+Rx2M9LSKY8hSpMU6nSGI+4TSPGDFFG3XOJ+7TTQxPB2SXfK56wv2FDIf11+bfjq1Z5NQJz/0Tvl7jsQ1pdrtkqiJaY5ORJKTimO27d+Wr+WNw/cihRsrLBKvCToUWrACBWo9hj3jQfXLNpFJjrqusoFza0Mm1o3bfCs3L1SVJQmlLjwHRDrha2DAZ96+fhvCyiAC8Hfb5pE6liwTpqbeBl9WD1iQ7rFfWYKHL8bl9/gp53XTIJKgXOeLzqv1YY3khVzEZeBZjrrgVkM+Sy4QMMIQ4IU0+PtZsKQLxMzXRRoL9BBCBBFeg8RVqBLqjQ8iwjybyhyW9480EVN4/2DZPOvqcwpG+3UOUx5U6tA7uPX5KAtrqbISaS9p5XX1BDajg7SkVSiVQmVUiLpEZs+YlGKe+eeOFkkiwu9AcB2aWiLXF3Vt5CpKRUfPaFf85wBdwFiAlZ1F2ZQsbjOwCqX9Ud1ZPVoh5y95djB7tzut6ODoOAduA2ZwDyAgBAno929bG+skG17b5XV/jkFmx+m1+sianVKgZyE3/5g7Dpwyd84gQkCEmRKk1YfVkayNZIC6201kZb7QbJjtXDfjscUOtUgnpWUOgfGtu2yEDF7t3oNtpY44w30aRhS+VR/FP2pL1FsM8/amz0rR9956deYkuCOEx3xb+Oh0sKLn9bbkUG/dfClkxbZoarViq3ymY2xfCwOLz8kgUlSlJPugyZ4jXUTGNN5GrqNzk6aa+DjrpraYLe8twgXy8RBfq6bZiv+wB3usvdblJieKWMBPxe/JD7PeBBKGMwublRLrns3CBe8PwtVVCkxFVfeWeoQuMvwFEhoa+UWdStXhSyEn2rL0LWYjr/CtmIBepRSIm/3EdlvzgUETkweT8vfwkAOS5AXRbyGaS9oekX5EfIlwAEKHoaNA0Bj1CCii5/xhQFk6RLUvBTFkk4vTMVIkiN1A8oAv+M+gnhqXQowSz6S84tTLj6nkOistQxhkiyThELiBCurpZ69XJ6vxFJYUhAmIou1OgPIPSdIjWSnCp8nZcgxI7WlHjkuV0TKYCUwRHpIY9cZEaFJgBJbpLaz6nVTCJGKO6QKSBjIlBoFP3U9x4oExQ0vZgHBdZpzdCGKwsrmKFFGAWYIfKKTxU/MfpHZmBoKqyaS8ohL6YRTgijANu4Fjtk8aEfdwbHvdRj5DsEfbhpuBr3YMusOYCgDIIGBBfMmXNzCQhxR2eIZGOSHdPwh0TaXr9UnEMYhBmu0AvoscNB9q13xEQ8UR/L1A4BB5NqsaFjv8UDHmNLjyg0J/FRNX2EsbuC6xDGsYIf6oOl7MMYcdWFHbg+N5tlWTByMLEGnAzM5+onca4wXLue0kqJHKjnd/AVtfGFF65ZUv5L7yKwWsdTjNzMy4zZjacRmQzS69ahtNzBZ8m3fzAoMsnhxmBEKmNwepuKNESBuMvX/UGaX2CCh2R40DH8v5FBvtWT1Cge+UuRcyrkSJy7ZNuDCpjZJsPyhypgS1Q7XqOqc1lO6GR1f9L+DRyrHwcNyO/ZGjrqSu0gEdp4LRAJjpEg+XE0G7R82Eoa+fx70chfr9xPsNR+425AiXZRBR+IVM4sj1Ppz1unKM6NTvnXFao4HvwvZde7rj8e1qCLlQo/gkKW5IFKObuVP/M7TtXsEiF/iiNapmhGP6g16v4VAZdaCm7dlrA6wux6RdpUcM5ETP4MfQ7eFmnKP2o7wMYWMvHaxhFEBwjkapT1lziq9A9VhVPJjEWMKzksfp5hA/UCZMKNvLoPsaflVSSib8ReessdQ82/Llqe2Va6WGMb1YEp9YNtwiP1gJrY0GXB/IZaoW8NEdrvRi5/59A2Hq8uCZ14OMcZOoLS1PD+cYOD4cBAfOsd1o4fnq6T7NAICTrMclP2NMZeI7e0mLqpxRyX3+awsrvtFh2qbJGbU3peWeIR2ngCZ3yjJmgRLEqPJHRWyl2arPzfIFqTiZpVtYMXja6UzhryWcKMlboBvtJaxAQdJ0unhfGx1ArjYonQ8bByOuKc4yjigu+0OQnJHU5X8UqKl1fQ6rKjl/+JOmuaSBYCa5tjXEwzcUrntpLZjqe9jhIGwiS6D4GV2pPYhUsl+wW/2QueTEGhonYEnzQU9rcSincIEYbSfj7LYX1HyZs+ROwQWWg9+Mm89EcgPPIjWVVCmE6ltI1QhoN+3b9FqWXqScUzG5w7TzqkWum8sWUSxqyLdGgkpm87I7CV+pwHid5CKETGADm2mii1FpKNZeopFbZiqkyDO8VDti4XZOOitqY9+7IOVaNzIyI6I9gonbp1AwOEvRPPW4GpqEEKAb+NtRRpjW31oLVXcX7z6W5j0O4FNHOOaDtKJWvwJrsc0FKwLA+I7ooc+eu1Egyq5FUBbHuqdh126uRdC00Y7SefxBzIX6mpvIt0eDaEq+WsUxFR8OGEQ+zto4PsGe3fIz0F5KSKg/HcyXQKRKdiYFgnD2uGUFpLjr/r6xzUJYQT/jXJAQLG6Q1ZPyv01HorBBjrhMJk+WwB9yfxh0nSFbNnXYol/7fMMOXE0OZs2ypFwvzFdtiMqqGJ5h3fjoYZLZjHqzn+8rEoE5wAebOzxq7PkmiOnSqXRtHJTvBHvu6meYg/UQbzMg04hr0AmtL6Zk3wZnANktyrOnt38Fz2kxODyn0DrRMll/FgM6KSxCyH0sC19YsSBiy3ErFOKLF+cVeCJD20sJRfnDf7KRQJtNPSP6LumoMMWMPETRYiswbkogYRr6URfUv9Y65OyBsrQu40dX+VJHx5TS78IMMncVzGqQcovleT8zFQhEwhREna64px4bCx2CdRkbiy34jCInszXO06giixEh5TdHLNBm1yXkQeYck76jSc6/ZNDl2yWRJxqmUprZihbjjCMZXJYRenDtamvTunDk071x0hK1xUg7kGTTEo1kLye379zhQOjCdJFrpXn6T2Aebs1FMlgMdIyDZrOACp7p6tbpBn9A+4CAEe18Z/7RGhMkJUg6CxUfBsFkivXmFuUsZPnoWFsSZ7dfIwVNO+wvA/5EUHxi80uXOQE9SnktHXfdxPho4dpyDNK6KUVkLFOESQRak+RzTfOPAuVqHPKZYDPy19EaqrSWAnOJL/qtj936quU2tLyam1g6YbgYhw8KiZqcWwp9U5hJ+l2zagsg7DSsE49/tN+VUtsn4rZzYbg2o6eh3zkzt090/7IwtfJv+qo2mfnMWnDrJUcvl5tosvy4skXTMpWnBxmkXa3z9FWt8+8XOGTJgF0GHQ4dhVcgaD9C2SeLXBX9JHKZGWNz2PtL174uc/y+zkBcFjJDxVrbhco7ukudgtqJcjGB/ig1th5oYGKGGOY37y5broXHfQd8mYMrVK4qiu2VHs+p7VjiS3T9Sk1+Mzb5XyB1AoH2lnmz3mwlL9xNqVDoq1yLw1tYpjw4PiYrLwFGNtiS3ikN7d8LPoiMyYcCGT4rB7fqeibScEtogODRTODc6+/piYwpEkAy34DBUO9DQuQmQlH7Zgg/j7VdJbfxvvqEm4ZPInLy4QZN+tqH55phmjjYY58O02edPoSLPZ4Rpue/7tptgKM3bCMwnPysb2uHUrtLhBWVnLIgBrW0mMIzmRvVygrotPa6fhSSH+nDgEHZfzowRsVnMDWgtL6/KpNt7ax9rpurWaCaLK5HZ+GoJykgRbM9lnZUO/7tljdPCZPOYY4ja/Jz+rjGiwLKaqTMhswJgvGmAeaYigVQrUozPkkZuyZSPTS2iMguzWfPalTEC+AT2liwZs+dFWwxRTxZkfyMjsyGEdLWwJhd4gBIr1MjlJ+wdIsbUtsdIls2XEwP3aumiwmF52Z+OSNmpAxrk13y+ueJeiudRnLNauW26ZRz5GwV2AZIOmzChFwMoUMEykInefAqxUoJjZm/vCHpn7ye+Oqn5Yo+WzR/jzp7LGq5gIT6TPv6NlOCtLj35j84brPBx0KnxYNHYCcm6bXFL/+u+fv+KxC4aOYuEDnN8p1eiBk5Tww2Mgu+dotZ2opXlmjHoYJi769u3zPzutg0hUO5t2xUiXxSPDqLU31bmLGAoP/+KUcZD/VC0MKt3yM/tg1jGIOQeknJlZQtR6Veg01omxrXnFmMPSGhbiUcWayxcS9VytckK8eVm0oRfNr4xvU0sTaPJT22GdZfTMAs3xgu5zL3oPSmaVQsFr+UMMSwsRUmrudGH5/qTCNHrRRJcOhR9k0/sf1PR/v64R+8+0Y3qF+Pj2ej4hP1TRTSPQBq88mhDtzacQKCvlZALZHUgIxPtYmN4iT4LnynxXgmvCmeC88NgSbBNYAraq0pxgDhyxqyO8Lz/XLT+WBVqulskKaW9owIkCuQIdrut6yrme9va2IaKgwIwQahCXGxTChk4NmeDF7A6DtrQG0zW4/iP/Fk/rOepnN2+EV6TdprpLpLyx2S3suy8arD9BgQ73FLeiwFVYxTv0irhxmPOZ+QY0s9+F5+C8OT5483K88T46jtNi4CUbz/QIJrq5/+ixhBjijqdMxG5IhS/Tfa3RIdoiwo5kgXGJPhBpEBabHO4Y85/b/uzxNDkmw7M8LR8dxGIv6PyX5WSRW0wFza0QIFtyoQVjAk4wLCBoj/9prLV4gSsZluTXLWXZh3S6zd7cX54zu5RQ+CvztngqPLkuKYm7r5/H+41xl94YF1/HKFH2VN4Fu9C/YX7som9tddExlzf/xanhn3OMPJbU3m0u/na03BVxDXGt3GVbubip9t7jB44R/jmOAy5etfpxBhVlZOumaYtjOlvG3IF+B23D4kiRotSgy7Ko4ewp8zyE72HT+6vpnucWTb+/kvuxl6vsimHGeiYjkR1ms0qqxsQEcML87o9MRbrFAqNJyIW/T/K1aB+6qGMGGq/A7kjKqX2NKW51BQZr8ELQBi2zYKegJXJYeJsB9eGYAlfRn/0sG12nGU5uddEwS5t3Dbr9PqFb4Rq/HlEu/jZd7jIcx1583ytGzinghkuE7sVK153zQpJwSiyb/oiAkZq3FNA7a6xLu0k4mKEyBZCaeGq1sT3q16t+6t7HNK93ew2SQvMBSUfVrg6hK1lGpry+MgmpJsA+fFRDRt2G276IJENOmwdzgtWZ13NsfUF+dcHT+ie5Z+1PPzWxVbdvWqZ9s9Hf7qM/i/8KH9tgG0kW2GCa6LOqBdhc+BvtnB8P5HyC/jC7xxRknMpta//8gBvMxT+U5S7Ly+WufxxdxFwMeAaeudZyUDDOsIB3rjXt89lHcEFortUb5/dBJ4e7xHdQNP8iOWL3s/UnHML727gLKxsrTz57+fbBS7eEUFsyDU1OTIj09hUxTkmlhhPOfYyfNFki9i8ZvC9g6OWm+nXS6cTEHJW/M7g8/n90jFXGR6OzI922iAGUCQ49cCDaj6SM2avEypXRLeTtbNcCC0DxqdG/XelNUoL4EQtZFomUlVUcat6PrwNHvuyy/M+e6IWKisD7VvuldPKrRILu/Spp39zuIqaefd9/M6erLsSLuoVReCEjcK+NkygrzjSXFMG0TvXLLlI+Sm7reC3qvGhQxdTTERcfvsQpylPGCeoYbH5GA+Gq02aezDkznlKbmhg+UCc5SwC2ALlKH8qhfuoXHK8/8mdDxy/jY7CxYe/5jvxR78jIUe8G51xDIxwb29zyZyNwLXLWK6nOUdC1QmGzQeoZXq7Y4D7mtIG8i6vqI1c1TWEl6I/2EqR9NouDld2XKraZnYYZUoP7nV8gLlJjqwHir2ezq2lnaxZr0hLOy7Ws9i33gVdp6PeBO468mHyRjF4OtACrgbgizaGUo19LaRjvdHcKvGattXMlM8AqunGSQ++CAkZFQ0SsXqLhhsV/jFYfqS71n7/YPFGCrUgwsxl4dXBmcL3URrSpneczQXXMc97/+ajALDzBzD6sm12ssDgedl7/nvnzxtoiHCUx2hsnKYsAdsbfKb826p7ZJfwyRvXfjd+1UWVSS8U6F6Sjza+NIJ2yT2HDvnOUa6Rmeg/mwvrxsYLsWrlj0hrEi/fhu/R1jTRG9v7/d4VEzL77vZmII0elnx9q9x241Z+udYJtgXx5dsdFhbIMPu9+cVVrqexKMaGc5OCYWFN9hBRMg/W35a7J00a1IFndN8mjQl3uGJvELhgq6WCeuKUc4ofJZcQKVC7Sjo9Ctgcs96ZVll8UWVZzUMYplVUng0QTy91WtVNqsc67i+2r93Vd8iu0gkQI9qK71ofEKqMTEnC3d6jn5qAEMTyWpXJ/MAMNkC2QqsaoxldOV7O22loZz49U1VQpy9nPO9pYW8pqEIQefdaVA1RaVWZzPz+jRwa/6fSsiLdyFZ3PK2s+XsZ5juhSeXFDc734rMxTQrch17xoADtK0EtY57Kst80Ovf/+YJbK2LAEcXOwZ+hurwRMLBWrrA91MquVXc51sJ8ry0N+uor+vBXjp6v/xTPUqDOnfyiC0AcRz+vkPyOqiPHCn17Y9iPkiM2k4CSD4cpPG3WDWpr0BU3ERESvfbT9pPaH6fGiX7aah1hrt367d/vhz0sqyyr3/rh75/4Put40Es5ESMKBIPT+rZbiz8dKiz5vUQcOvmiTa17kWSC/urt96cqj/7+cevT/lbM3KgMKwx1ILT8PsKxgLgQOvwWmOdYy3cU3wzjmzLGmnRY3svbnBdsZ/xIoaG+hRbnQWjIXsdOlPbY2KXFvttKg7gNkQ+DwH/WQS6vYkxe1B5+9zE/rGZOSNkaMNb6i/rtnRwJfrzbz6AVG+2u7fWzBfJ7cfTohuxYPU1vDWMUOBzlxiMXSd9dFxYxmt0x2VKXdSHJsEUC2UBlqVKDFxiqgAhmOJUACGPka1TsDdFK74e9/9lW5Cp2stk4OkaZ/hq2F/b18o9fssJAkSiJASiBAEq25pXVa6qDpbkVZ1DEXpV6FQ7WgugXqGgU1XP5LEJcB9w2QqaZDB+TEWj9uS0m0ahF/4UiydP/a5WnE96xkQKBuqfHdEc/aD4yXVx2c6Y6yFCeOTfCzEoZjU0arEV/eIhVxJYFrfRybK80P30l7fwehR1705CGmlQWftw4cGn3Rnfv5yOE8sNV1mHl7XffZy+tqt1pOlHOedW7d1gYKOZhzpDG4i2Fqp7WLbXVGegKcK/UGyj4mPWXTS0yFpekXU+YL4+Os8dH9TQ2Lw4dYAwOs0AucF1M1MS6XlE64KVZD9bfRVWCTVIbaWqnJ6nVH44puL+w1G3dltzvS/rfoHyZragwqUCNBezeqSo82LqbpfIlrqdoPNLLugCExoN69RbOXbAxMUGd/3mfRyNIzT10r7u6brZQG4KIHg3od9jspqWEpkez0upNRRcVLVHm7RgJLzzD3Sm13I0KZx8f5RXYFVFuOOp5iRuYw+15MgXCUG1/zOPzM8OKG106N935auLgDRmrUERkliU1Dg42JA9Cce0ad7WrIdyTopnxAGZMEzZ68/KPMxMmygszZtN1XCzyzkijtgqsfvgPbigwOaZSTMaFypJTyP/yfosKys4k4iK00dk7th1MQuJl5z3OEgQXuR6fYYf4221LjQwKwW5kql9gnQw5kVEPmTOOjKt8a50lyiYUT9zFrb3LJqT7R1fZYej2Ba/J+yWR5ifdKg3zjiWnC4P30jXwfNdwxzT5QlGQC47NWcybi4s3CTXHC+e3MrHxf/R60fv0AhxxBT7Tzzet3Ec1WdlXbZOwCVo+HbVbjP59fGHG4xVmR6xqt2RHjuXxti1tk/YuWTMB+/AMkQmdvLYGt1w/9EMw/+9UTE/gCEjEi9mrVoNH2czb0o9H2RLk8gLuMKDm0hGgxLm06E0uNr3n7Q2ZwSHQkK6qnFJB0MCTNct3bu0l7a2PARJW2DldVd3xRVNZ6uLK67XAJhPScvQkMKZMVn53OlwGnT/d0V2Bo3/1gqj7i2V0khOxYk6ofHVPac2i7DmxyHN8yKiRQ5wMylpPyS8+k+PKbAQldslZUtFaSW1K09sCu9i9GMVM4IhCMCHOFd+xmCDcm0AyyRG805UbnWF91aQjmaHoCA7+PlyYcHxemicZTkyaEsLzk5o3i8qobZYU3SxjWDbEFm8Op5RkQ/IfOnAkvrUfz41AuJYulxSq5KgcTaVP581dujLqkmfXtCRVGHfofYthOegajdiCh/914u+zeSh7AeJ2HlqrmfPtMSroGr83CWS+AQ+df4teNoUTxJqa8gvpDEZy8E1LRyaxc2YmT4sz8uSz8XtYel/fb8N0zlxv/EZnLqQV1z2pqn9XX1jx/Vg+y0PUTVJO2qFc8e7wDDfVbdYFZEU5e3FPS7LwTMtHJTOnvwfK3/W0U4foab65jZp+USE5mZxtOzdl/ysGW9R+jT7F12ae3BLiha1fSsy/Udnc+HvR0rzGvWyspEk+d4RYVOezeoqKSqpVa8/Ihz77H3bU5F1bTa5hfXJ0bm1xSDg9DnxzLhoO/dsx3d8DRyePJAPvVJTNv9KIu6CE4p2WyB/5Nf/uezxn1U6kDH3XU+0FWK53eziHy6B1tdG58Y+QXJNzrVL9AUnqwvyjoh99to1t5EDbFxzcyIaOllc6MT1TUJiYoFImJCkWCY4E5zaiNja1lZDLu+GcG4y8jPZ5dWsbKJbeYzSorZueayoAVyvFoOj/+fcioB6koRMz+QoEVx5NTWMIOSPTDJyIhPVZRG8Vg1MTG1MT7mjN9Ige6ssptaSBVPbVPbMGLMzMLz6SQQRJCXJCULCvg75YeGK4WVf5CVaWxQvEik+HAve0pnIja6iigk3hCSfOo4XvUUHcydqbR0k6AJifzcJV5SpyRUXQpN1JQVcMLDkxL8w8kJvvfjbHZ/eANdUlgcvI/TnFAJKPhhq+awWhuYYBLwmpl0NuG6GHQGiIO3T+76BYPX1E9VM3/TJusZ7LDe4r2P834vTcMCFSQI0sYiUnNyWhvaAorYvP7qwvkfdX5sbCSa2AgxAqaEhmRJQoyM36vNCVBkJXM48mSBQk5KZw7NCEt3rBTqJDj8zMWoD6esODLpUQFhKWnRfjZZk9drWZhA8B8heR3FoMf3KCweyzvZ6SKRuipJH2kVEsExceZVnItLPlUyU/kiBDwkwIqmKL7ERkbvAr4FfxjA5xcANVydf9JZ0jCuQm7k3DBloKf/2x0iIhVuLaHYTMIkOzcrHJpCs/ijeE7jFwUceGuNT/47KEI47q6QFrE3pZB3iAImBPAjjYX4IKwgnd/NDlS4prhCpZlhi/Xqdnw4qQPm+HTruqqiA13q33ZTIwQxnYNZ1Cqfm/Yyf6ztvnXGrtlI3sJHpzzS8D58Pz84hpOeT88F4fPmJhMoJvqHrpn9OUO5u54rDWEhuv68MsVzA5g3eQ7p0yYZ1JL5W3kLXALFlp5uk6l8+CU32GX3mmO91i1VpiagWXDCG8X0jJAJ21E8XABPTExT2CbFdOoGEMDCxtmwhNF584RJ5yP9CivYdyHEz8zvZc57pdTXZKfDPiJJ/r0zAbexIUZj1x7Ae4FTlkZa96OQc/LREnuCYbd7IzNkUKpd1QkfjYUhuzt0zB0Hjcp8pZCsHph85b4yEjcvDILBb9CPNTZvbhRKarMNc96/cDsAtBoiYXbAP3bEHy+8O+pjwVD9Q7SJbdaHWKfz9WkheIYyIWtI/IVMBQAAgzy2DF1vyFtLQf0MP9/ft9s8k8lp8hYLbkV8MLmsuZYM689TntUSjy24uBGTpJfauXX09VOc5AH60cKh8QovHMHOGcIYih+55xsDGYx8F+ZzPOUC9N7BkQRMU6SS09IFNdZCyWvo4udUN8g22zAkxO7OAld5ko3JSl8Ly6xZf78fjFkudlMwOHKDHZIQzgxoqOjglMu8hvepQwiA5OAM30a630Z2ypVlUnR9vrbvRpn4JlGzfttbgX3MeWCi5fra99iAtmy9BK9q5t+SSY1vasr61IZ9O4u4ISpd3eTlWJz4fLlC37jV68uMuG1PHLGYO8JKLteUrReXFZ6/XpRZK8XFV4vKy5cXy/5+tuDhb+zFoHmlVfwFZIS+wa+QSCnWreSeuZ2FcXr2fT9PDN7avNYX05N7SEPt8Td3B9zc5XryXVNT0RNF/Wr4vV0xHmHT3JyJaPR/Hp2kqK61QXNmfDqPdpVLj/1JBXgFZjHNtd6maqPVN/00lAXHsIRmzA7t6g7TRgKOCe/Hy1zXb5e6vT75CKiU6WK6BYRZjti62ttC7Ohz9tAyMC/pfv8aDS/7Gz+1ChfxGmLyTpgL4/f7TnQ2SYu7z9Qt10+QjD5DNSCYDgGT8B72jhQz6/w431pOl+we8fYGPycBMWTrrbRc4/UQfEZB/s7KJE9cmgD9Fhh8F8YcjUw1GEl8sURV6B/TwZuZ03PwDOmcPuWaqrDKxDghNu+Esc0b76jSxCa8TFdn2gv4QeTCFlLwLO8Hal66bp20kQyCMleIL3+PaCT88vtvrt3OPuGBveBny6wG9IWDVfrU8eShWNpKanj48Lkey45eSwtzePEkzmFGVMZHV0ZEwMMHOUK8hkDp6Sn4bndSLuni8pptotjuAGsIw5T4cVamYyzKnPS8/0XrMKN4dy/GgFB8fCgTu6tm/kGI/vEuiv3dh1buGhaceIBVUWrQffs5EJ5qiLBiM5Bk5pCounFYeQyGgwrKyXHk5p9bCisZqp1VHxmmu/eIN8CVbpGP+3nqfnvEwdG/sxRXuL+UN2S8dOpMz9mNKffJKz0sglNDt4IbDaB6UKeQJxE5wmF/KSMREBHl66FhkbY4dpUYgDFuWfbhef7M2TxWiUZwlmOq5PUxCeyywbv6xdmGmdzcGhOhvJLZTiQrcIq6OFOvM2y3EXkWxoBg/iady1ZN3Xh0sKhmVEOK3LwSrdpHDO60DD4U9BVndfBZryaPzZXG2UrFfPnCWAxg8c2OTku0t9XxDgplRomzmUTJ0yUQO2SnADfYoCO4B0j1FWZilh6JrRcQZtzSFw9ni6KjaTFH/TOxcTfU44TM8QJwpzqOe9EHUExarKcT+bGDXjyTAvRF8gyeaZI1DZHsfIwCy7Gxy3yq6hmhsiTzMfntGvyWHr6fKmk1TUoutIrJiGIoI/UxhE38K1m51+ZFy9m/tXZlbmdcMZQt/X4dlfnEgPn3q06rK4gbxKOZHUgChFtPaTbfMS7g7h4genN8+H0X+ioN27zH1YaOhBlOEG8RWVgOLZ6p6fMi8gIdfj12WMmujks8tGtVFTw6YpN/sQE/3llBX8zYSQrKp8LeZMu/nPMHiCRLpyOqK6OmBYmRxwBBoZ6RB8+kiyMmMZkCZiS2Yz02UxJ+gx1SSb0jJlBz5jFH+r6Hrx9O6CaE+jgHlvDOc6IHy+Z+KoW87+VbYB5LfCtPfFDtJOZk1k04nsaccejMMQjIvmALsyGOw+A8e+P/6FTT2AoO/njzB+7e40VWuOemAmf2PP884+g6fP28FrC+yHMFOH/g4mXJWEcNJ0TUO/xSJ+LS+6TF169JIzP9moIxj5YYSByPtqd0feavvfj/Rb9udCN79jWFv7nk4xTOnzR70/A2bajLfL3BdYOztGMvAS9156jdwwTs9VR/Y1EjcyEOqdGwIlQx0FVkNDGYdWircNFRV3J0W/zWmAb7Oi4PXX7kmZtqsI48+2povU5zTExNXG10DPbbxnbnFM1NPc+NO/gnb9DaQscbrzQ2+0WHVETS/Hfj85lzuXOFc53ne8533d+MPBhBzmGgG8hdJi0VKV5KGh7Kg26MVRgPz32AEZLP8D9+qIqplEOnd4aPD0Qx1XHda1vs3B7SWrnNeqg9QvH7WQbEAzO47N2njbbJsHSBZUA5rs6h39oQmYiSIgfDUfZQFcCsMUZlbvgY7YeykvyKaxYi8hG/eXqL4ZEf0yAbKASIOgHHKgh+y8EHirwHb0r34ncRA0AiwFdG4aji40HU59ccGZLjxcloynZLbERINsaDizAb8SUns6bDTVewJwheD271aDe0n5+bDcUsC3K1wB1olbhCO3GuGXcuBSDZpBimIJRoZOyiuo5DrwDEeR4651Zln79ESpAHvMSpAGqXH+Ccvl9aQJ1L/CATlzrmZc5RUnor6gIHcMdKqIKJ9cSMXzPQguga1BhMFTmn1EVVEiW1IqYSeldu4u3aFLXHCmy8KX2Oz0R1QKIhUtCqOWAUwN4Pd09ZLWssshxng7sUPVAQ1ZO1R6GuWKZkNBaJZiR7meRSZm2IGft8P1FPej1cdnlxgH2AD2sNGkG3vhfiqF1+JtBBFX+Wvr30/G4r8eLBEBAAFWoLAYA1Q8ApJPPTmpFat2UTKRK0cgF8aNK9AVPuueg6lDfq7tqWktZOaxi1lpvmnevl9Lf6Rt6ULsNYB2wF3xG02fhVh67oYew3rB6rAAnk2PprbKv2w8cYZix7+c+i/Ot85Nz3wngQjwDP97f8EU0MZoFmitaHlr7tbW0SdrZ2se1P+603gl3tu9c33lXR1XHTqdAZ1LnlM6Szn2djzrf6/yuK+na6RJ0ybptukt6unp+epl6h/Ue6bP0g/Wb9Lv01wxQAx+DJIPDBt8Z8gwJhhJD2g6FM8ISkZ18C1fk0ifFIsgxqZUHMh838ScK46EoxLYUl2bpL3UlLg3WWfVX3VV3aKRG7ehYV3rUh77pr/ZqnrJarE6tVI/W6S29bWxb28P+rdnyLWDPWnnrt1XaamoFWhn2mvubU8wTzcXmBeZV5u3mB8w/oNSocFQCqgg1gVpALaJWUAMWYgtbC5KFwOILi3sW4xYPLXxoY7QFmopmozPQ2Wg5ugJdj25Fd6MH0V+gJ9Bz6C30FAbF7MTYY4Ix4RgGJgGTjpFhGjBtmMOYqeninlpGWpIs+yzvWNJYNNYR64clYVnNV5IAK8VWYDuxp7GXsfewd63CrUyt0FYeViSrcWtTa7z15F2XjQtTT58617i9cVfjn9cNrpte55dz5HHyRfI1p4+cfun0uSbXIGgAjgIgyrHTCEO5e5sm8DZKFItAhiQSHTQTp74w6vGBWa6gffVFmEJRK+ha6DnJHJ9Wm56w6ohxt1wKn5urb5rJcanUgM0d1P6yi8Q8a36el7smW3Ill35nG+HNE0Lht5WUGz2UnlauS5pXGO/I0zn63I7F6fLAUlcb9auJww2eH2oqUJjUmi1tbaZZh6wSXXsht074DBbF5X5F262tKqyrOkqwj/7UCujPB78XWpmql4nUQ1oUlcAhgJTX7hzDjI/ZroExTrzYUJ6Y4gDK4fl45MEXoTYU9wTa+VRRBiIMEnjKKjqAF359C01azadi8fm5wj9nLqlyDanZrC6FhOVkzalh6nSNnyd2pQRNFxnQTtKrxqqJ57C2vT02nQ6kKSTEg6gYRPyAR/W/CjdlEi/IE0SFJEIpEhW5dr4CheCkfQxcCvXzVyj45Au7DO5BSUUpjeFX1Zs1nbWQH6XwzYb7unViV98LdvDxTaKFzucVHhetL7GDrTlr2ujevhtO7zwnqp0y1npjjnVjzv4a+UiflWh36fGx2jcU8uBnjNZ+klCdchJsvoQcrWa19cpHl7QWData9fy4lSX0+B/L3jkHwZyunKYBM2U6WuTgCCaGOA0PTZX7M65WDzj/P0MJpxhpzZJiBepUAvWI+8TrfnpVPrsnRvbJGAoEABtQwncPGUiOFxLCsmmVKjqw/xqYQLXZPaBKTSQXmZZpjp8jRWkqCvfcEB8jdApmFJz9whgRsDr4OWdPQY2K0W09YkJZeMS9MSV4RYhaDDczhUWBotSYgIXtHlFtDkjK1Ym80kpLvSszowXLk4KWA+UjGi3Wt0WFEKLVFMx/l+8wfcp6IuIzhDQhcp1jC650kIPHA7lCna4JP0h+2TgfOHyBg3+XRVHIoGJRqyVcSDkUH6ht3NEL5mepaBKRsAmGxZfallaIPYYLcVHQKsWIZ7VOLLxteOb91PyIWGdbcpODyhtU5Rf+NKrVe69cRrtPDt1oab7YphcVy/aqGOlb32UCT1rhLh1QfBjM9v0aFtHVXq+ph3wKatOd8njmHMxLRNVhV9+ug80S8zAvP5mn4aHpEicHfr3lV/9y3K8sTFUlcHoxIw744r55FjDY9h6GDl5LHAahsIRWUkT5KZ7dQyTqRkReLNov6M6jox3myRvRN3AZpF+XVKbrYVxW28xCIwVyoW0mTJiMYYu7oFOgjFdpaz9ShpNXiGo8skeQow17UQZa0Q/6bn806Ins8zHtAuNqv6tUGcYacrcYZMaeWNgljmGE6upWFPv6eMbauD47brULlKkyCc5EEkiNuLcqWsBi5mQTseWk9nCxxMFil7EELJCIN2Q0MWlzmK1n7Y4U7w3cbbZJfK5H0TvPrhTr4fEdPO+WwfmrLQxDdc66Jvi4Gg+FG1TaiI72zbd0kAz7vBGe7W9FO6IV2vKBI1RiaFP5BaVR/Zf//V2clr10WUletsaAjoU+Yb64vt8IiXk+vg4js8B2OJztr4msHT0KrY+lkBzPXWuLMzuixa4s278Ow+TmYuHzaCpbpvBU9Zg7Wjt5Ee7sKhjkKYREIxIjhzLZS5Ma+occiiIF1MFs1TKw2/3yD4cPSXDQalSN5Ka2tupe5EP6a42ObrRfqMi9SiWKXUQDNWw7NPb552Qr9FDPsVcHHP9FUERsrvLntX909LF0iR4LfvR+Uo1OOpjN/9Mf9l4UalXLFVgh7PlHy30+zzn/3vQfDMHO7m5dk12v6qhl0bx30sLr3vVMVuJZmQ4Y9ITufzKg8BPlMyqFR3fUZMZC+tFE042LDvtmELzUPT83ygzyqRrMk4+q/FmAAXZr7szlbazmhfzNOCVEVgdo6ZiwDsUpS+LbGPdVT0QEpps0zstNXG4KT8xpE5+jAlO7hOX4dB44Xs+vd5UBBbRmbfZZycdg/DUDhaLGWw6N/VdPwrbn11JhtBRmaeuRHQCeSRstjdlfRuXn4uv30t+C6CCdA5Pd/8taLxYxZQd/6cMUhMQCwkCHM7KPqXrsXr1WnZWVRjRVhVFiiZlri8vVXYGmdW5qSa7SyVCtpe5cKbOeiJvNKCTdakn16HwEKLbEZDH5lTUNAr96h4m59PhsxaFcM5OdaJ/dZg7NoqEOjWK1Q1XJ3CFYBodX1bng4hKjWcglItokTigKIn7UMhmqjdlEwiPnqW5hmjDDQPqJqCZCju1GOzMYD24dlEtmyymhrUuTw2BKNz4sJGEAK9DZx06oFyihieU+TEliMzJa/RpBPULqFpcwIQo2LnHgeffcazvn4x7kUnEjRbzGW9iQEY8n313nM96sosSrFN0aIxo1lM/H/uKdORtl0khmhzwgk1LOfZfb9E190kgvCMZwGPnsxQG16w/3aEVU/PEb0nPw4Vsn+Epg83M/wgCyzZH1ulTIWFQ0XIpiImq+a8Cviz+Gx0z5Dzr4EwV33UjW/L6GNZ9kouLjoXRFHYohLyzcJ3wlDCHvmqE9g14dN6rzotwIv16NQ0QNS90sGwlIoq9KLL8eOyjjJ+/4N4POLXr7vYL6hUZs+l6F/0toa82q/nNuRFqrksV4HI1g4bgMytDb8551DqpRw7k0n8g2mTyQ6/xEQ0oDV1afdGGp5aV0pyO2/68FviRFkVUi/qGAtfqA+tAxbN5mZBIu9pNVX1hYBRLh8MN29Qsr8mxlhXkWzlraH5OyQYDHIvjT3zTqoY5RIHaN+s8pYd7AZ+7Fn+/5EfENSoWskbzxlGih5W8XnzHTDj53VafbSX69o4kGtvDJj4r9zYqF5j2NEqeGcfBzLisn5mG7OYvzMGaRbttWpBQerOY9FaeMDQR8PUQCZdcO7yUCnxSdEtYBt/5jJQzBpRJ9cd6kEPK7J693pbj7Bvh7ubuSQTsH6HTARrojp4aRwJ7j3X95eUptzt97+PqXXz4YPgcEY6J3fONv/xS8Y6iNcdJnegyv+9v29w7PUKVt/9AXB7bzy8JAN5PafqxV5na/iU+afaz4ZkWDxkO2mGitSg7TUXQEP1mueS49Zxg/Hbwf1Go/fQ2MJCYP+uZ8QZv18FxvL/H/iq4t7sT0Cdh+Pfz44XiEJHD44Xyn928djPplx4Cr79aPdZPccgGa0yLq/M/CEjKyK/1PPtron94QlZ6RGdt0xP71Tk9rdAF6b09+jbvxJvYZlhkl0lSFZuWytsyKDrO8xWtisWvy8aXXUVE5ws8/KWHD3vVUGHakK2eCDB20GZZ51xw6pN57HiSy4E7bsQDTRymsVoc+zSw6KLAognVLC7ZIjQxCMHGxeuPm6iubbynNUVjy+fbWrY75oy6+/dFnjjfSlXMcFv62Sd+KFC2qFMSdtRRkzw3wY7pSXwo1cdDAaFo4naNZEw3J+OKmxPA21JrOHpgvy0Jfmz1rINzAdqYKS6NtyXGaomJKihNRm047fZOnFle6Gg7+MM7N++dv3Je2j+58lK481GEwVpkVpJkg8w3e8uA55g59BnWMUR/DMfXe8+QNHOq7UVjCZ4AJiMUzlCk/O9/v/OVyYCaxQMOaVPFPeElUvFsihh+pcffJfvkGnnWjc1C2rvP7aYbW1V+4d9z9tO6ICuvgYB7AUKXyYTDF0LlYYIlVu3pVk7qFqX/+Dm2fxScuS/UZi7f549Ta5fOG+sanDTepm3KjmNPREPP1/JeuUsXoGNXrhbJ05Wwe1X6b5T7T20v0785ZeVHOXfPhC/jQe720R6h5aVQPHBkEFeXQZtlmVS1q/XzbbqQm1s4biSF0pqJdL5XYn701a/3GYm9fuRSgQPd/qaONjXtwg10ulcpRcNZQT9nkqLyX0Xiba42MhzJlBeqQ9r5DMJcwEd7v03SQi+UqPV1qj9weGi+xc5yve4fmvWjmAhL7j5T9h5DtZFEJ/xiiYOxvMvb81L//7mNbgUF7Ub9qrXXbXKPGOnVnp97iwfilBSeilKvj5a0H66WKhta/onyY1ij+/zhaYX7vqB38lVFQe1N3i+klwlyar327J+/KZoZwfTOq11tPxzRLnfNa/Drac+dnOZ/HITlfBthP15lWD08hcPWIU0WcCG5aSyJpC+8J2pzb3L45iaMGesN2HtDzb2ZNiSb3cl5lJS4lZIpVn8+SsDkg3iR1YPKqqucyGe9hXwa9hQdpT20dwKttrSSBYEX5egqz+v5WGQWOED0xoUg4torCAnkqG27bedvSZL7RGUBHrLaUiWldcUF/h4USBcYb7SGz6dpBVvKwOlqGiZbmRNth7JEvZykyis4DlXPehZgaOTXqdNdMzLZC1QpX6KPfpBMaUUyq0yUrE+nfj83IMgr0M1q4IM+AkY2p/GnbQGfa2KYbrGaqTlnxtkQyS5u3rqrhK2PaB7YJY1pLlCJ3ZZcGvswyWagTZGzWsIlBEPqls2VV57u63c74MWaFgHdD2PzSoB7zbBW4v5juC7YVPrDd/epP9fMODXnZ6jNpT7LtBpVGMzOcXRqzpXeaggU1ogj6I4deuhQPirGf+WChfTkuUepKgozNhFQhSo5YM9+wAsCMzN/+o63RnmpQd7bhurah+0VAhG4mlTWf6Wqr1B7V48JsGznOf5ertb7LSD5/UfeoRyG88ht7aEA6kpuVvayY+vGdEWGyKrewQKNSGtAwoUtvhPLbpw2EvbhZlmAkM0iwhEL2wD1b58CBiLvjwvari/DSrY2l2kpOccSdveJ6dQ6UbXLvz7psz3GJOk1gYm46Cf7TY1SMd3bUDjMnPjkQ4AjF4QsLwC1XX+Fa0Hd6BAQ2wbGkDocpNvmIR1kC9ylxmHqHn42VelJkysycgo7ieOJb9d4Z3BfmYnq66Q8JjckgGAbvSiWU2ZAYxG/bzdqHn/1WLTrLT/Q7FmwGqfPfLVAoU2Wjj1x6RKSnZ2kWp8cxZIcdgR69b+vgoLJYPGl3nPg1WXnf9Fpe+Y6y5DEVgb5i2NU39zixNG2mwbHQrTVwCcIsF+1My+DxZVlVJQuMRB5lYsH11gGmrTx5vzjQn2ux71Qy11QHblrjaFddV4ff5p8+bQ/lDgQcPQERe8QR8k3BQVPor1WdbjnSM67ZVgPby4cnGh98GsSTVpTbun6/1pSomenbcnQ+sOaxP11xePuY0p55R+6O6r2ntvu6+fxscrgjpRtb/HXp7vdLV5ee9mBgc1/onyiVW7Ln45Ek5egikR/0NM0+zwLkdz/4/+V7oPKrVR/Y8fU14F72T+P8YxMVLrgKBsC2G9iZkibyrtH858nPzdZVKJ7Xsq/GYMMh8Hy1dN7mU4L99hUNwgp3myuqO/pdNdNhFRy2MxrIyHqry2KTAtkfWnsiNLoSZS4QnagEhYr1VhttjniYPoFsEdG4VUcRK3kfTFpgS+2bukwW7ODrnAUz7UG2Ew+kvKM1X067KfhSUkLrKUN2GJqoBPe4+Q0ZqnFQvzoiDkbKbkHr57V43lpaxQ8ot4C0UOpx5zlPrm92rq4WmmqYFiicEc96d4zoFX+QUqZLK8EcalFDzrXw6roOE4w0HoAbeCQjkz5rBtlo2/VjKax4LoNT9iIlvpc5HlcVuZhoxF48LnhOttERCz1H+wkFSeSD10qNWP/Uzmo9e8HZ+Wy6z4MnytNC/3BMXDCOUB/uCc/9Jzz6995Jp9N9JyggVDKnAuG6sxHWvxXI+0GSPvut+TfnYyRoM7ijpNaa7Bl9BNLsSHfNxJR7yjkz5cW42QFKjAX8LSKvVlr/cmq/n4hAIJMfmFmVlSVq4l7FCaH87uxs9LQceuqHx4gkgrGODiBEaWpoeWCE3D5PWeKZbfOW7ZpsAuXUb9G8S3PuYS+qmq9hq1c/q/74fXdo+JHnMQNaLLaDP7JsTx2ouWar5ys/sl9HFB0F9h9XDRuPalZR3XbEoJTyXfBPnVrPw48zqhY9t7w7A6c2aMPFSSBfYnFfvH0vVT2y2Y9ush/sosDAyUlfX0x/4K1kdfJQXXf+pp1PFf04boz4SmSt3M3v0D2+L9FEk0v+Of/aEF0xnUus6issyK6SZKkg7vN6nyUUPGdVZM6c5umVjUg663ViPk2kEcxt1QhnaEuyfYXH2k3VleEnaLP18NwPYjm7XnzbLGWAepsOGhIBPbfCtSWE9G7RIm4WlDYE+Fj0+Zt3GUs5qtwfchjnx8PoWBiDw2lhJkWtq2FfmeUER+yfyx++hqIkk15p6ObKPcETUdhn5j6sdwhF0ZgqlLCvz3vsInMLsR3KdLTO0lP/OIqz+K83dTaNeMHRoxvj9Sj0RI52epR/7xnqwPNozvmUr9WDY6tAoFRqkSjjM2Pxev/oUo1MGSEOMp53YoBWVUXJqvQF7aUhtN9HHVPWKaf11bB9Ks1hn55PaFS19JnxtjcmNQKd5WNl5CXS/A+W38zbPEPetjdXKN/UC21CxQq5SOjMU6iFVTbXkCaNHIlehlKG3HWnYxnZndeeMbzAWPnGp0lbhiFX9TEBvlr1X5SjuCHkGQhhG7xqscF53cnDOPMMlqeHINjMQMLkvzpcSWNLUN9BplM8ybft13rgHUYkGGOLty9jznLECakpo7bXSeewLkOOQEPDqi4nfG6USKhbkgDk5gahVIC+U0MiGf8Dhr992LRohZKHBF0LZ1vGvDa/d6xlNs45k+VvoYgGLiM31/hdvK5yTFkjcLRNxQftzHBAlrlAbDI9ereIxB9uoBiPKd8em8F9B1duD3+c4joyNOcwOmtv9092VIy7PJJ9EhNU1b1Puj3JNiWIH1eXF7nrMEzgfqjsOMumv3/1UQtP3F1GKRt4JeLgKDNu31pfgAn9b+hm3YwHDv6jPC6x7VWP+wM3E7t7W0d50HHj2sHDjJvgcBMtX21NkDlN/y6aJxD76ThD6Y7Ih5pdXbAcKg4RIKGP6Cp9Tv+kv9HbCnbKO3F0ExES8sWxwfFbIpwCr0eeHD+e4nAN916l3AXnBkZc2OSlQTP9sLxzawgwfZjiEz0WfqIZm05PhU0n2Viz4/XHayb8dpdZTMdfi2gdFba2qfPTgPDnq2t3bTlUqzopEXfFyUH61nHM5+YYWbzTnNBv60f183q9nn2x5/Lkb5ZtcZtPR2Y9cl3YsxMDYw+dEvJh9MrXenF12rJw72378L1xBzs7wXZUbvRTA+cSiwv907VWgNoajkWEmgpwL6fwW1c1osy6IKCK8293w5r+Wn8Chrk70LdVbRLYzX52htpQsFBpxgKKZu9idf5u9JZdAnM6qPLllH3sgs8W8t/zpG4j0DuNadOHKgSM1XRuPRhWA9HHllg3Tejaj7czKv1iqeTsAgyG6HHMaHSQPWBxrnG+8N8AEymWZWhkTovh6LFy1BcTNG50hukkiXrOncf3XTPq8QTOePzunuF7AzW5HDPFksx4a8KmbFDkG0efjFiWSz3ZtQ6TZGcbsOPpJvOk+slIhCI3xDCRpGrZulx2EP99t5Zx9Trvg3IHNuV8JuEdmsDDdV3QIg7tzd5rTDxo/7BA3lcjQy2sWskoh5AeVrGiZ2EoG+4+hTs2qa/TXpzUlfdODhFGs7S8OEUmxgvEjGAhcN3ZNE1kVmj4BMx80ZYLurzWwG8uUBZOprEVYRH8r0Jg7kf5bZmVg0SG+aH+E+dgeUuTBW5paVoqSxIOx/J531QkxniZG9pFM3MQX+roeSaTonE1bgfDmHeTEWRcHGVxN0Ll/Sdg7H1ku2H9nWaGWLbUDmPyoqJqnnejkg82Y0DYo1IslSXEbQHHTncv6rxBSUbRqttUCPip5shwrkKCjHthZd4O76QEhnCGnu+ZKShxXTmeRIRuVh33zHPB1viR51Z8gPaHjjoCh8r7g4TPDoaP0FT6lVzPyXb99Wn0cJXNNg4xFRG19fCfDXRxtqLSPP5gevCk1YLqtKLMkgCzevUv+Um7HCQfeV5JUz5RpqBbQMJIBpKFFCHLZpO1SAoSh3wn38OqSfCzHfI79O/8B2iO35n3QZpDrV2+6LOnkpOQXU/cAWmiX0JlCV37UqaJL9IRHbQHD7+JSnAmCpqsFjoqy+MPVmgPnXWSZMOBxuIYaVwUjkwSMWI9qqVxyW3+VZQNNWfJlc40gwFD3yutjlLJMIZfzdYaDkbw/+Mh8xEERhUE+l9NtHHTlq5Ltn9Ek1HNRwvLv/x03DFnNWYr7DEXgHgLomq+AciZkqsrUgLhXk+Y6U+eaMuecoeVmm4UVIfzrHXubGeRozWX8/2h9IQo7R25qQPdLqDXmCSei3nc9y/lO44Kkk/kt0RBVTV4HiecEuqzecuXF0XQtOk2tnEy6vklL2qweMUYTNgv6OOld5Ceftp1Z/7BmZ+G7t0Z/E6doskixgVz8/Pa6zUDA8/kch5DeXb3uL+OXiAT2Tgr8b6vZ5b23lfswetaf0Zp4X00snm0CjrJ2inC1ttNHbF2lNe7rdTBp7+GhQm5ZYEwBrN5tGsS990N/TI01H8n10TWqDOWyuKlLMlVyNWqNYfdkaC1Fc7MPuLYWkSt5gxfmUclJ+0eP0O2ck/FRD+evioux2IweCCZskruHLKpzMobLGU4DsHM5rS2NZ2wtkhPdBJG3qXZCa+HeFSjtGgzJvkE1NyAU+DONP/5zSqQdvvPAxWw5Gj2qF/a4dFaF4Qs9aK+BsunK78bHEzrk1+6ljyptlpqbUvFxU8iXHOiyhPjq/gAPHyGu6se8H67QJRHj4rZAFPc+dh7lhOQbSCZe9D1oOXlb9yw8rVLW1DQnwxLUZCnWkssi+4kEhNyJNPKNf7j2LVgs5Zt7a8is0oji9dhIesD7vvmu8c00L+6x445GpRinGJkrd3m60wcjLmCwEpTqnqrG+chvF3psEEg5+2KwGcfOL+4fm2S8enBoe1kvVbfFaA93/EfLw2Gw/zJ6pBKGc+C4DexGRza6AwdjFBJWpTViUp7zrfaboCdfT/JUpUodNzERDLLT5l9drA3k0iysK7/6vg5LH+NlQz1S+VKGrpueOz9n4on4/wS4zncCI5ROwssVgrm4mbpPh82Vcnk4KWmR30KmyXIlTWWLNs7O/byc1WKvSkkaVx1YQY+4znGAX+ctuudUvRb7t4Q2t+p3MqOYZ5qH143QTZTEjodn7+2MNEolfWvRKoIEjJPiyoze9+rN0gWFy5XXmlCWh1f78BahrAJrr1JX3LPVVf9vECgC7PgurH823AFDP0h/KvrK+o3R9//5+sWqko0Cc5Ij91V8USgGXWnKVoKqvnybuZjXEoVj6w271dkfkDoLMzeS7cu1/irZPsOUx3bdhNrFEFV+/7xPKJBUiHkzTjPVBF8vlxcDxMtrGyNZVVMTLuSEqA+amfPtW8osxkMCuN4MsWd+/cdqhqsKCG6zdpX2SzvPKvGREOEt1rOig4iTYr6DYlacX/uMm66+eJE4r1qa9yXKwwkQQbATUoefBgCi5CyiL60cHN3BbbMyoNXIsDDDBTMaZ46Qf9d9YkgD4qjWHluv1tnEnhLXdxRHwt22bE2TP9sJpjep4LoYqfwm2djZdZyq3GVYGORHeEvnoPAeNA6ZwKBZAxH0GZN6g3rEP9yMhMOKYk+2LUm97uenoj4mhBcV/WogbIbzE7Y8pmW/stVZiZWh8Ut0SV53Q3nPU2TD5zDFee9TQVuUMV9566q7vcm6yrrLbfKSGJx6W3bG50LNtHJbPbCVPR7IQEo6EHO7zfzcbkNHP5EjP8x588UjNAfPib0HwQFHk+uvnmrcfzaio3+bW3z3Y9bL2qCZBTM/uAJWLV/6vgRa2hYrz+O82yo9Jkz0oGQaL0lmpKetO5xgs0RXEUHJ7aIE325S/1k68mdLo6CH5hWdLm2vvls3NW8Ux6iUsdclZ4KU+jC/hLkbDl8/mydrnsB51LyT+AnUox7N2qIFBAGohoQh1XcFZQ3whIgliYt3lCqbAmIoauiL61iR8MpFN5JYTlRbEiod6AcMYCYnETz+bWeu4wHkxGFlbUoms18Iw/fNTDJ0Yw1NL4Q+p9GWLVDpcm2frex8M5ZegHNNxXzcnSxwKiw9z3si1xeQnC5jYuphX2BpqVnL6U2NQQRYRHl9YgIp1NQccJoS6UhpTD+bZ6Y/OkCIFImnmvGbpwrXKVIIeoT8MT0KHYODu61PAY6r8nrnIAJVeUSIqhuq9ULVZp/zH/P7XHvv4zltlZhq9LJt71e0geiXTDZeCes5CqeHxZs+sF194UkO70hMab6l4Lny84VHokzyogG/FtSiJKabCYFPT7lnwGqurbQjV/4pdOLLHGSnWYBI26wt+C6xt2/eOJ7Iv+kPsNFaJD88gR+VWwmFFvOPlp5K83OjBv+sCOX1Zez5VyfLNdj+I5h0eQcVf7ln5eK/jwLLyD+zVSpICyAFEN28E5aLhau4J1cMY+jIx7u1NpN7RaYzuinELj5Cozv4Xxm9JEnahV7f+fg71P9EVRmqXajXilZUQacZ56fO6wll7z1tK3GLk7vP/gBvetenRl6hcs2Ljzxf1o1wKvbxJbSnsj3QXiU6ChUXUo9zIOumq6bbg+g8/Xo6PyjuAxITQHEpRIRVhhMjpem7VKIf+nBbKiq7CY1Am2pcbO2ysndK9DH3qMmXVbk1WVfatO+K/AuUp/TYTUkVvouXChnYSvHa+3k86OQdbCcYWbjQtFPVUIo/xaHd2Fcy3bH3NkUNiOg7z+H0J5/nzy1NY9K5Hl+pnnJysI1D2cIeUpRtMD74xKWrfXFxJBikqy17cSdk8+9y+YmOqSVKiVdvSHBkfa3w8kneSNp7NXgSwbF4TaPRJ6qVn/JkO668U8f9o9GK0W25AhhPC/Yp+FLgsvOT/IHJPpmDF1Y0CtjeU6fl566htxESJz29GLZKkURz/Rj+eZWbiHUdhEKaYE4lg88xBan6w8jPU04iYeLG0Zw/z/X7CfdXHKCTpefvfrGwS238Z7K4QeRslVNHQ1b2MOCgh3bcPCpS6Lo2o4vx/li8pvMPcF0+Krq6b+fVtikjlsbS+NgjHjHuIgcTNSlkuR0l2DclGRloTEeTBAy7uhDAZ9TS9O/13fk0lvtYVPqRnavsLU5Dk1w5EvU6uXuvJQ6rv2HGyer5ozln3df9A/MQhL9f9P+QWx2hfPOLfE0zUgLVuxISHlsMOQygp/22ad+6uLMjMpNhZ5TTnsploDGXPG1KQpH0Y7OaEVXzl5ScXJwzBuCLMoJd/swSb77o249DgVH7RuW+dvng8M3OYbc2KS4RL56q4478BTRpQ+s9mionEqjvb8eUmiC8TJW9l23z2Fpfjbfl5Qs13fLbKRSBPkNGhyYcmCrBncuiIxWCgZ+q+vq6wc6RmWCIuIjIpx8whji+r1eNOyvZ74A/vWHE2Lthkp5daFom/qkUg9Kc85LOX+Y48StW/b7k08jCXLFiTzXdi16AvbsfISqWFek0ZrS2ctuioYKfW5Q4sRznV0pEa1ULMEapU5MKoK6g6UDj5xgSwdkVZSOFmPAYpdR2uf3UoEibl4etf7Tpq3ssFuzkDiCOhOuCyr+XgaLxe0EEY8qL62VDNr0GxKFrwHHPqP49S2MVTPd1kilFiRQn4l8kikSS6Xx0ow0mVwpRoYime0509fdfVndwqPuaMl229Wggp449VGHKubVyXSZSC5PlZn/xF9H6HRPdI9MEdfWmSvKLHpu0XHFdRZj4Wy5hCPP1pXOWb3mZkbzso3TlIjp+rDWJPd4gbq3ftyEKntc9/dP+FB+E22JemrlfPSPich1mSwxEv1ndkCrzAbQyHoyH2fYU+unfd75eR/mraOfzfutGLRdfR2yG7MDe22ffEhkMLhzTNdY44qKKnJ8nmVHRhVBRq2UDJlH/lW+EIgASlrtcQ6/I3KIReoBfImtFqe77iyWd1L7gPMTf3sJJ9I6E0ByTFpECDfzwyAsEUSKko7e1W6tCyw8AsVIdJFlUFtcHagGOmguepPSBODRDqufJigc0w8RCxBREJlHBcMWPgjQLHoSMujNQAOPmRTsKOeAicE3scl5rAfT49pmVZI8/574cEoS1A1fkN6s5rSVMBjR2FvUXBmY8bF/fpSSfxtCCf5IpGGRmhrJQpKMeUfFve8YVuiMkYNJA8PzPoQI1cL7Zx1AT+YYmn08KDXfdHDd3qaeAWXKtqOWcytk4q0KEHGVDq7KLB1SelkX+2ahrRFh+okCjGsLNM1ntt+DPMFZzgkAXP6YIwCAq6eue7HuYAcNv+KpAmCDAoAAY5sK++4uoIOXR0L9bSzp7JsEWg8JjcuJuTPTDj2cAFHInEMhzI40JbrqYHjYVkbpo/EBLAzGemhUBqLrAKakJj8KOzbWBVV4/86AwFQ34rmpm9cQbccEznBdOZdyf2a+ZcGUzTHbWaY6mZBuTjHf8IGlh9dC0hoCFeEpDcModMujAOi5+C1bOBCbFF99jLTD5duSnpjWVn00k7jS5v41oITVa5XTXQ4CJJTF4gAr/gu6+IBgSxVyqocEq/9udAAIPQ/pg0YyPA1i9w6aTeg1hlXPfHUAZSlpSK5ILIRvuL2Vj3wGuvSiai+R1h6EioYnRQW5xQ3WnuR7qIA35HZJ7fXhgA0azOhcFNF92AxdLEeos8FSrkNFTQBLXU7ljy2lfZp8EE50trhwoq5zsLcvPG0186cowwUb4zSU5TBcNLiT9gps0cLc6XoOLJHQ8S2TL7URxJHVaUGk7gRFe7o+ipBuI1TXVQmSYfHBkdBhSppQoas96xoXP8mQAKBTTutRWDw99qBaWSdgz6DbeSET76h/bZ3pa+JbNtULyWmBdSoQk8wagLcZuqgk8x0gpgYwCceSfCCWWKPCxqqoyPhuCTUNIbeBr1WHVGZ4EO7kWZ94FG0ZdgPnmz4dlJYBYGTTUNEwzEMLiLlU5xqHKioBIl1UAHEh/MpY3ZzX78kuJo57Q3l8LZcNh0mTjPFnkYeGFhJA0sFiBpvFn/doWk+miWhWZbwAS8Ld+RDkctOHwpdtPhZF0tSM2X1sRFKjcLachtvgoxU+2wjgF4U+gcDjU3CZ1HQYP/gMPOw+CwE3fbZSeFT6kiTzWg7pB1+Rqd9XZSnyNWE83ySbv2+WzlpZ4u+GgAyhbPly5ErnJlwJuXxCZDmk0qzWTApzODgZiQ3iIO2KC8nMwFBEUZHG1vkWTyzJbGJyZoKaLrAUaFrf2v4GjvSONDiekcufR3GBVPkkU0XuPO4KFGn65ubIJ+IhHkUs0+npga3l+7JzZMPy5g7P09XKVQMwRYoT1TCd9XTtHOushVo2lMrvlWN58bSHHxUISJ+SRKN1kKmlihRJYZK0nGg2YDkmLFggUyISa6JQCpXUKk2WSE3MklSJNEI3UxZkgxOV8cSfo9enUVkBTruRxwEp5qSa182OvTQOvuYo3XU33eLEmQtXt91x170Rur35e2Twct8DIo/0WHAMzve8x+72xj32hNgGP/4CBPpWkLCNpWXKJjMiHEWOCN+ItOQfSsDIw2PgvrrzHvOEJ/Py+HjfPpB3KHWnyaaaZoqlplvrLj+42z0GWGCgYjNEuWaOCy6spFvMNoPziUWlXXF4y9upt+ANJY9EThjF278N1BMuQvwSkHhJkKBoMWIR4gjFIyUQSSSWRCKZVAqZVHJpFBZJr8JvfveHRAnqy/IxY7lGltljngBbkt4tppRBVRy/IYbpJdJFapk0smQXLKd11isoJFdee+2zwUabbPahj+z0fxZfdFWgUJGl6chTrKTZdnCid3O8HJF4P/rJFtkaauAFhRaaQAoVjdiVqKIpM9jQNF+jNq3a1RH4Kl2J0SlUh6deeua5V8V71dX89KJ0zfVAbTNVChkxOypLGcjKUoZAqtFckrvX1kVC9ZuOxDOUUNehQ5mnL6r+S12VNCtqm076cqS5o2ka336Nb1X1L8VGRXS9yHajrfUS+uXfyDr9Jm9kPeqsL0wos15Bp3LCWc52Pied45TTK1YTVdYzeBPgHBYARMFJ5zjl9H4bfzUO+SluD6O35qZKhbK0nGI9ZPBN3CQZMPqib8HU73dHZUD3h8Ij38yNbjn0tPwE0P+pq18i7h4o1sCA/oasdLkMGszVbPqj2u5r2vZurjj9QMjaSU7zQXF32obB8JmbEql01pSzZyGjzdrNgOHeBAVrpCSCRvPCV8OjkxHU4bqMIFWwQs0Coy1BT9RAfYM5VfAd6TRBiWiCObobVfX3OKBpXjcM5ue8kTv3gfJQNX38h1JfadRtKi7M1VTkCMcLIUHEXsc0ZV5vcOLPujz/2pxflZ7zb+A0AQA=) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}
@font-face{font-family:'Space Grotesk';font-style:normal;font-display:swap;font-weight:300 700;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+011E,U+011F,U+0130,U+0131,U+015E,U+015F,U+20BA;}
@font-face{font-family:'Space Grotesk';font-style:normal;font-display:swap;font-weight:300 700;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}
@font-face{font-family:'JetBrains Mono';font-style:normal;font-display:swap;font-weight:100 800;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+011E,U+011F,U+0130,U+0131,U+015E,U+015F,U+20BA;}
@font-face{font-family:'JetBrains Mono';font-style:normal;font-display:swap;font-weight:100 800;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}
@font-face{font-family:'Sora';font-style:normal;font-display:swap;font-weight:100 800;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+011E,U+011F,U+0130,U+0131,U+015E,U+015F,U+20BA;}
@font-face{font-family:'Sora';font-style:normal;font-display:swap;font-weight:100 800;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}
@font-face{font-family:'Oswald';font-style:normal;font-display:swap;font-weight:200 700;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+011E,U+011F,U+0130,U+0131,U+015E,U+015F,U+20BA;}
@font-face{font-family:'Oswald';font-style:normal;font-display:swap;font-weight:200 700;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}
@font-face{font-family:'Fraunces';font-style:normal;font-display:swap;font-weight:100 900;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+011E,U+011F,U+0130,U+0131,U+015E,U+015F,U+20BA;}
@font-face{font-family:'Fraunces';font-style:normal;font-display:swap;font-weight:100 900;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}
@font-face{font-family:'Anton';font-style:normal;font-display:swap;font-weight:400;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+011E,U+011F,U+0130,U+0131,U+015E,U+015F,U+20BA;}
@font-face{font-family:'Anton';font-style:normal;font-display:swap;font-weight:400;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}
@font-face{font-family:'DM Serif Display';font-style:normal;font-display:swap;font-weight:400;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+011E,U+011F,U+0130,U+0131,U+015E,U+015F,U+20BA;}
@font-face{font-family:'DM Serif Display';font-style:normal;font-display:swap;font-weight:400;src:url(data:font/woff2;base64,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) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;}

        .app-root{
          --sayfa:#DCD3B8; --panel:#F3ECD9; --panel-2:#DACD9F; --panel-3:#CBBB8C;
          --kenar:#BBAA78; --aksan:#F2C230;
          --motorin:#0F1D3D; --benzin:#C08A34; --lpg:#5C7A67; --zam:#8C3B2E; --indirim:#2F7A4F;
          --bilgi:#3E5C76; --notr:#8F8570; --metin:#0F1D3D; --metin-soluk:#5B5340; --metin-silik:#B7AC94;
          --vurgu-panel:#0F1D3D; --vurgu-panel-alt:#1C2F55; --vurgu-panel-metin:#F8F1DD; --vurgu-panel-metin-soluk:#B9C2D9;
          --font-display:'Fraunces',serif; --font-body:'Manrope',sans-serif; --font-mono:'JetBrains Mono',monospace; --font-poster:'Oswald',sans-serif;
          --radius-card:8px; --radius-ctrl:6px; --card-border:1px solid rgba(15,29,61,0.16); --tabbar-bg:rgba(220,211,184,0.94);
          display:flex; justify-content:center; background:var(--dis, #D3D3D6); transition:background .2s ease;
          padding:6px 0; font-family:var(--font-body); -webkit-font-smoothing:antialiased;
          min-height:100vh; min-height:100dvh; box-sizing:border-box;
        }
        .ios-card, .ios-btn, .ios-switch, .tab-btn, .sheet, .haber-card, .pulse-widget{ transition:background-color .28s ease, color .28s ease, border-color .28s ease, box-shadow .28s ease; }
        .phone{ width:390px; max-width:100%; background:var(--sayfa); background-image:var(--bg-pattern, none); background-size:var(--bg-pattern-size, auto); border-radius:16px; overflow:hidden; box-shadow:0 24px 60px rgba(20,23,26,0.28); display:flex; flex-direction:column; height:calc(100vh - 12px); height:calc(100dvh - 12px); max-height:800px; border:1px solid #c8c9ce; position:relative; transition:background .28s ease; }

        @media (max-width:500px){ .phone{ max-height:none; } }
        @media (min-width:700px){
          .app-root{ padding:0; }
          .phone{ width:100%; max-width:none; max-height:none; height:100vh; height:100dvh; border-radius:0; border:none; box-shadow:none; }
          .content-scroll{ padding-left:max(16px, calc((100% - 720px) / 2)) !important; padding-right:max(16px, calc((100% - 720px) / 2)) !important; }
          .nav-bar{ padding-left:max(16px, calc((100% - 720px) / 2)) !important; padding-right:max(16px, calc((100% - 720px) / 2)) !important; }
        }
        .nav-bar{ padding:10px 16px 6px; background:var(--sayfa); flex-shrink:0; position:relative; z-index:2; }
        .nav-bar-row{ display:flex; align-items:center; min-height:22px; }
        .nav-back{ display:inline-flex; align-items:center; gap:3px; background:var(--panel); border:1px solid var(--kenar); color:var(--aksan); font-size:15px; font-weight:600; padding:6px 14px 6px 8px; border-radius:var(--radius-ctrl,8px); cursor:pointer; font-family:var(--font-body); box-shadow:0 1px 3px rgba(0,0,0,0.08); transition:transform .15s ease, background .15s ease; -webkit-backdrop-filter:blur(12px); backdrop-filter:blur(12px); }
        .nav-back:active{ transform:scale(.94); background:var(--panel-3); }
        .nav-back svg{ width:18px; height:18px; }
        .title-row{ display:flex; align-items:center; justify-content:space-between; gap:10px; overflow:hidden; }
        .title-row .large-title{ margin:2px 0 8px; flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .yenile-btn{ width:40px; height:40px; border-radius:50%; background:var(--panel); border:1px solid var(--kenar); color:var(--aksan); display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0; flex-shrink:0; margin-bottom:6px; -webkit-tap-highlight-color:transparent; transition:transform .12s ease; }
        .yenile-btn:active{ transform:scale(.92); }
        .yenile-btn.donuyor svg{ animation:fiyat-spin .8s linear infinite; }
        .large-title{ font-size:29px; font-weight:800; letter-spacing:-0.4px; color:var(--aksan); font-family:var(--font-poster); margin:2px 0 8px; }
        [data-yazi-stili="site"] .large-title{ font-family:'Manrope',sans-serif; font-weight:800; letter-spacing:-0.02em; }
        [data-yazi-stili="site"] .app-name{ font-family:'Manrope',sans-serif; font-weight:800; letter-spacing:-0.02em; }
        [data-yazi-stili="site"] .ios-section-header{ font-family:'Manrope',sans-serif; letter-spacing:.03em; }
        [data-yazi-stili="site"] .haber-baslik{ font-family:'Manrope',sans-serif; font-weight:800; letter-spacing:-0.01em; font-size:16px; }
        [data-yazi-stili="site"] .app-tag,
        [data-yazi-stili="site"] .haber-ozet,
        [data-yazi-stili="site"] .ios-row,
        [data-yazi-stili="site"] .text-row,
        [data-yazi-stili="site"] .ios-section-footer,
        [data-yazi-stili="site"] .empty{ font-family:'Manrope',sans-serif; letter-spacing:-0.01em; }

        .content-scroll{ flex:1; overflow-y:auto; padding:0 16px 16px; }
        .content-scroll::-webkit-scrollbar{ width:0; }

        .pulse-widget{ background:var(--vurgu-panel); border-radius:var(--radius-card); padding:14px 16px 12px; margin:6px 0 14px; cursor:pointer; user-select:none; box-shadow:0 8px 20px rgba(28,28,30,0.25); transition:background .2s ease, border-radius .2s ease; }
        .pulse-top{ display:flex; justify-content:space-between; align-items:center; }
        .pulse-title{ font-size:11px; font-weight:700; color:var(--vurgu-panel-metin-soluk); text-transform:uppercase; letter-spacing:.06em; font-family:var(--font-body); }
        .pulse-mode{ font-size:11px; font-weight:700; color:var(--vurgu-panel-metin); background:var(--vurgu-panel-alt); padding:3px 9px; border-radius:var(--radius-ctrl,8px); }
        .pulse-row{ display:flex; justify-content:space-between; margin-top:10px; }
        .pulse-fuel{ font-size:10.5px; font-weight:700; text-transform:uppercase; letter-spacing:.03em; font-family:var(--font-body); color:var(--vurgu-panel-metin-soluk); }
        .pulse-price{ font-size:19px; font-weight:700; font-variant-numeric:tabular-nums; margin-top:3px; display:flex; align-items:baseline; gap:2px; font-family:var(--font-mono); color:var(--vurgu-panel-metin); }
        .pulse-cur{ font-size:11px; opacity:.7; }
        .flipnum{ display:inline-flex; overflow:hidden; }
        .flipdigit{ display:inline-block; animation: flipin .4s cubic-bezier(.2,.8,.2,1); }
        @keyframes flipin{ 0%{ transform:translateY(-55%) rotateX(70deg); opacity:0;} 100%{ transform:translateY(0) rotateX(0); opacity:1;} }

        .next-change-list{ display:flex; flex-direction:column; gap:14px; }
        .haber-list{ display:flex; flex-direction:column; gap:12px; }
        .haber-card{ display:block; background:var(--panel); border-radius:var(--radius-card); border:var(--card-border); padding:14px 16px; text-decoration:none; transition:transform .12s ease, opacity .12s ease; }
        .haber-card:active{ transform:scale(0.98); opacity:0.85; }
        .haber-baslik{ font-size:15px; font-weight:700; color:var(--metin); line-height:1.35; font-family:var(--font-body); }
        .haber-ozet{ font-size:13px; color:var(--metin-soluk); line-height:1.45; margin-top:6px; font-family:var(--font-body); display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
        .haber-alt{ display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:10px; }
        .haber-alt-left{ display:flex; align-items:center; gap:8px; min-width:0; }
        .haber-kaynak{ font-size:10.5px; font-weight:800; letter-spacing:.03em; color:var(--aksan); background:var(--panel-2); border:1px solid var(--kenar); border-radius:6px; padding:2px 6px; flex-shrink:0; font-family:var(--font-body); }
        .haber-tarih{ font-size:11.5px; color:var(--metin-silik); font-family:var(--font-mono); }
        .haber-devam{ display:flex; align-items:center; gap:2px; font-size:12px; font-weight:700; color:var(--aksan); white-space:nowrap; }
        .haber-devam .chev{ width:14px; height:14px; }
        .next-change-card{ background:var(--panel); border-radius:var(--radius-card); border:var(--card-border); padding:18px 18px 16px; }
        .next-change-top{ display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:nowrap; margin-bottom:10px; }
        .next-change-fuel{ font-size:26px; font-weight:400; letter-spacing:0.2px; font-family:var(--font-poster); flex-shrink:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .next-change-tutar{ display:flex; align-items:center; gap:4px; font-size:30px; font-weight:800; font-family:var(--font-mono); flex-shrink:0; white-space:nowrap; }
        .nc-trend-icon{ width:18px; height:18px; flex-shrink:0; }
        .nc-trend-icon.flip{ transform:scaleY(-1); }
        .next-change-beklenti-row{ display:flex; align-items:center; gap:6px; font-size:13px; font-weight:700; font-family:var(--font-body); margin-bottom:5px; }
        .next-change-beklenti-row svg{ width:15px; height:15px; }
        .next-change-beklenti-row svg{ flex-shrink:0; }
        .next-change-date-row{ flex-wrap:wrap; row-gap:6px; display:flex; align-items:center; gap:7px; font-size:13.5px; color:var(--metin-soluk); font-family:var(--font-body); }
        .next-change-date-row svg{ flex-shrink:0; color:var(--metin-silik); }
        .nc-gundem-baslik{ font-weight:700; color:var(--metin); }
        .nc-gundem-alt{ margin-top:5px; font-size:12.5px; color:var(--metin-soluk); font-family:var(--font-body); }
        .next-change-status{ display:flex; align-items:center; gap:6px; font-size:13.5px; color:var(--metin-soluk); font-family:var(--font-body); }
        .nc-uyari.ilce-uyari{ margin:4px 0 14px; }
        .lisans-metin{ white-space:pre-wrap; margin:0; padding:12px 16px; font-family:var(--font-mono); font-size:10.5px; line-height:1.45; color:var(--metin-soluk); border-top:0.5px solid var(--kenar); }
        .veri-durum{ font-size:13px; font-weight:700; color:var(--aksan); text-align:center; padding:10px 14px; margin:0 0 6px; font-family:var(--font-body); background:color-mix(in srgb, var(--aksan) 12%, transparent); border-radius:var(--radius-ctrl,8px); }
        .piyasa-bagalam{ display:flex; align-items:center; justify-content:center; gap:6px; font-size:12.5px; font-weight:600; color:var(--notr); font-family:var(--font-mono); padding:4px 0 10px; width:100%; background:none; border:none; cursor:pointer; -webkit-tap-highlight-color:transparent; }
        .piyasa-ikon{ width:13px; height:13px; opacity:0.75; flex-shrink:0; }
        .piyasa-chevron{ width:10px; height:10px; opacity:0.55; transition:transform 0.2s; flex-shrink:0; }
        .piyasa-chevron.acik{ transform:rotate(180deg); }
        .piyasa-ok{ font-size:9px; margin:0 2px 0 1px; vertical-align:1px; }
        .piyasa-ok.zam{ color:var(--zam); }
        .piyasa-ok.indirim{ color:var(--indirim); }
        .piyasa-detay{ font-size:12.5px; line-height:1.45; color:var(--notr); font-family:var(--font-body); text-align:center; padding:0 18px 12px; }
        .piyasa-haftalik{ margin-top:6px; font-size:12px; font-family:var(--font-mono); color:var(--notr); }
        .piyasa-haftalik .zam{ color:var(--zam); font-weight:700; }
        .piyasa-haftalik .indirim{ color:var(--indirim); font-weight:700; }
        .nc-uyari.veri-eski{ margin:8px 0 12px; }
        .nc-uyari{ display:block; margin-top:12px; padding:10px 12px; background:var(--panel-2); border:var(--card-border); border-radius:var(--radius-card); font-size:12.5px; line-height:1.45; color:var(--metin); font-family:var(--font-body); }
        .uyari-baslik{ display:flex; align-items:center; gap:8px; width:100%; background:none; border:none; padding:0; margin:0; font:inherit; font-weight:700; color:inherit; text-align:left; cursor:pointer; }
        .uyari-b{ flex:1; }
        .uyari-ok{ width:16px; height:16px; flex-shrink:0; transition:transform .2s ease; }
        .nc-uyari.acik .uyari-ok{ transform:rotate(180deg); }
        .uyari-metin{ padding:8px 0 0 24px; }
        .nc-teyitsiz{ white-space:nowrap; display:inline-block; margin-left:6px; padding:1px 7px; border-radius:var(--radius-ctrl,8px); border:1px solid var(--zam); color:var(--zam); font-size:11px; font-weight:700; vertical-align:middle; }
        .nc-kaynak-tarih{ font-weight:400; color:var(--metin-soluk); }
        .nc-kaynak-dugme{ white-space:nowrap; display:inline-flex; align-items:center; gap:4px; margin-left:6px; padding:3px 9px; border-radius:var(--radius-ctrl,8px); background:var(--panel-2); border:var(--card-border); color:var(--metin); font-family:var(--font-body); font-size:12.5px; font-weight:700; cursor:pointer; -webkit-tap-highlight-color:transparent; }
        .nc-kaynak-dugme:active{ transform:scale(.95); }
        .nc-kaynak-ok{ width:12px; height:12px; transition:transform .2s ease; }
        .nc-kaynak-dugme.acik .nc-kaynak-ok{ transform:rotate(180deg); }
        .nc-kaynak-liste{ margin-top:10px; border-top:1px solid var(--kenar); }
        .nc-kaynak-satir{ display:flex; align-items:center; justify-content:space-between; gap:8px; padding:10px 0; border-bottom:1px solid var(--kenar); font-size:13px; font-weight:700; color:var(--metin); text-decoration:none; font-family:var(--font-body); }
        .nc-kaynak-satir:last-child{ border-bottom:0; padding-bottom:0; }
        .nc-kaynak-satir .nc-git{ display:flex; align-items:center; gap:2px; color:var(--aksan); white-space:nowrap; }
        .nc-kaynak-satir .chev{ width:14px; height:14px; }
        .next-change-kaynak{ display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:10px; padding-top:10px; border-top:1px solid var(--kenar); font-size:12.5px; color:var(--metin-soluk); text-decoration:none; font-family:var(--font-body); }
        .next-change-kaynak .nc-git{ display:flex; align-items:center; gap:2px; font-weight:700; color:var(--aksan); white-space:nowrap; }
        .next-change-kaynak .chev{ width:14px; height:14px; }
        .nc-info{ width:16px; height:16px; flex-shrink:0; color:inherit; }

        .segmented{ display:flex; background:var(--panel-2); border-radius:var(--radius-ctrl,8px); padding:2px; margin-bottom:16px; }
        .seg-btn{ flex:1; background:none; border:none; padding:6px 0; font-size:13px; font-weight:700; color:var(--metin); border-radius:7px; cursor:pointer; font-family:var(--font-body); }
        .seg-btn.active{ background:var(--seg-aktif, #fff); box-shadow:0 1px 3px rgba(0,0,0,0.15); }
        .app-root[data-mod="koyu"]{ --seg-aktif:#636366; color-scheme:dark; }
        .app-root[data-mod="koyu"] .ios-switch .knob{ background:#F2F2F7; }
        .mod-satir{ display:flex; gap:4px; padding:3px; margin:2px 0 12px; border-radius:var(--radius-ctrl,8px); background:var(--panel-3); }
        .sheet-kucuk{ max-height:none; }
        .dil-uygula-btn{ width:100%; margin-top:14px; padding:13px; border:none; border-radius:var(--radius-ctrl,8px); background:var(--aksan); color:#fff; font-family:var(--font-body); font-size:15px; font-weight:700; cursor:pointer; }
        .mod-btn{ flex:1; border:none; background:transparent; color:var(--metin); font-family:var(--font-body); font-size:14px; font-weight:600; padding:8px 0; border-radius:var(--radius-ctrl,8px); cursor:pointer; }
        .mod-btn.secili{ background:color-mix(in srgb, var(--aksan) 22%, transparent); color:var(--aksan); -webkit-backdrop-filter:blur(8px) saturate(140%); backdrop-filter:blur(8px) saturate(140%); box-shadow:inset 0 0 0 1.5px color-mix(in srgb, var(--aksan) 55%, transparent), 0 1px 4px rgba(0,0,0,0.10); font-weight:700; }
        .app-root[data-mod="koyu"] .mod-btn.secili{ background:var(--aksan); color:#111; }

        .ios-switch{ width:48px; height:29px; border-radius:15px; background:var(--panel-3); border:none; position:relative; cursor:pointer; padding:0; flex-shrink:0; transition:background .2s; }
        .ios-switch.on{ background:var(--indirim); }
        .ios-switch .knob{ position:absolute; top:2px; left:2px; width:25px; height:25px; border-radius:50%; background:#fff; box-shadow:0 1px 3px rgba(0,0,0,0.3); transition:left .2s; }
        .ios-switch.on .knob{ left:21px; }

        .icon-badge{ width:26px; height:26px; border-radius:7px; display:flex; align-items:center; justify-content:center; color:#fff; flex-shrink:0; }
        .settings-left{ display:flex; align-items:center; gap:11px; }
        .settings-row .chev{ color:var(--kenar); }

        .ios-section{ margin-bottom:20px; }
        .ios-section-header{ font-size:13px; font-weight:700; color:var(--aksan); text-transform:uppercase; letter-spacing:.03em; padding:0 4px 6px; font-family:var(--font-poster); }
        .ios-section-header.sticky{ padding-top:10px; }
        .ios-section-footer{ font-size:12.5px; color:var(--metin-soluk); padding:8px 4px 0; line-height:1.5; font-family:var(--font-body); }
        .sehir-not{ font-size:12.5px; font-weight:600; color:var(--aksan); text-align:center; padding:8px 14px; margin:2px 0 12px; line-height:1.4; font-family:var(--font-body); background:color-mix(in srgb, var(--aksan) 9%, transparent); border-radius:var(--radius-ctrl,8px); white-space:nowrap; overflow-x:auto; }
        .ios-card{ background:var(--panel); border-radius:var(--radius-card); border:var(--card-border); overflow:hidden; }
        .ios-row{ width:100%; box-sizing:border-box; display:flex; align-items:center; justify-content:space-between; gap:10px; background:none; border:none; padding:12px 14px; text-align:left; cursor:pointer; font-family:var(--font-body); font-size:15px; color:var(--metin); position:relative; user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; }
        .ios-row:not(:last-child)::after{ content:""; position:absolute; left:14px; right:0; bottom:0; height:1px; background:var(--kenar); }
        .ios-row:active{ background:var(--panel-2); }
        .ios-row-title{ font-size:15px; font-weight:600; color:var(--metin); }
        .ios-row-value{ display:flex; align-items:center; gap:5px; font-size:15px; color:var(--metin-soluk); }
        .text-row{ font-size:13.5px; line-height:1.55; color:var(--metin-soluk); cursor:default; display:block; }

        .three-col{ display:flex; padding:10px 14px; align-items:flex-start; }
        .fuel-col{ flex:1; text-align:center; }
        .fuel-col-label{ font-size:13px; font-weight:600; font-family:var(--font-body); opacity:.88; }
        .fuel-col-price{ font-size:19px; font-weight:800; margin-top:6px; font-variant-numeric:tabular-nums; font-family:var(--font-mono); }

        .delta{ display:inline-block; font-size:10px; font-weight:700; margin-top:4px; font-family:var(--font-mono); }
        .delta.up{ color:#EE2D3A; }
        .delta.down{ color:var(--indirim); }
        .delta.flat{ color:var(--metin-silik); }

        .district-header{ display:flex; align-items:center; justify-content:space-between; font-size:15px; font-weight:800; color:var(--metin); text-transform:uppercase; letter-spacing:.02em; padding:0 4px 8px; font-family:var(--font-poster); }
        .fav-btn{ background:none; border:none; color:var(--kenar); padding:0; cursor:pointer; display:flex; }
        .fav-btn.on{ color:var(--benzin); }
        .fav-btn.big{ padding:6px; }

        .detail-card{ display:flex; align-items:flex-start; justify-content:space-between; padding:14px; }
        .detail-card-actions{ display:flex; align-items:center; gap:10px; }
        .district-sheet{ max-height:88%; }
        .district-sheet .sheet-list{ padding-top:2px; }
        .detail-title{ font-size:21px; font-weight:800; color:var(--metin); font-family:var(--font-poster); }
        .detail-sub{ font-size:13px; color:var(--metin-soluk); margin-top:2px; }

        .fuel-detail-row{ cursor:default; }
        .fuel-detail-name{ font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.04em; font-family:var(--font-body); }
        .fuel-detail-price{ font-size:21px; font-weight:800; margin-top:4px; font-variant-numeric:tabular-nums; font-family:var(--font-mono); }
        .fuel-detail-yest{ font-size:11.5px; color:var(--metin-silik); margin-top:3px; font-family:var(--font-mono); }
        .fuel-detail-right{ text-align:right; }

        .leader-row{ align-items:center; }
        .leader-right{ text-align:right; }
        .leader-price{ font-size:14px; font-weight:700; font-variant-numeric:tabular-nums; display:block; color:var(--metin); font-family:var(--font-mono); }

        .ios-btn-wrap{ margin:4px 0 22px; }
        .ios-btn{ width:100%; background:var(--aksan); color:var(--aksan-yazi,#fff); border:none; border-radius:var(--radius-ctrl,8px); padding:14px; font-size:16px; font-weight:700; font-family:var(--font-body); cursor:pointer; }
        .ios-btn:active{ background:#000; }

        .takip-row{ flex-direction:column; align-items:flex-start; gap:6px; }
        .takip-prices{ display:flex; gap:12px; font-size:13px; font-weight:700; font-variant-numeric:tabular-nums; font-family:var(--font-mono); }
        .dim{ color:var(--metin-soluk); font-weight:400; }
        .tahmini-badge{ display:inline-block; margin-left:6px; font-size:9.5px; font-weight:700; letter-spacing:.03em; text-transform:none; color:var(--metin-soluk); background:var(--panel-2); border:1px solid var(--kenar); border-radius:var(--radius-ctrl,8px); padding:1px 5px; vertical-align:middle; cursor:help; }
        .dim.small{ font-size:12px; margin-top:2px; }

        .form-line label{ font-size:15px; color:var(--metin); font-weight:500; }
        .form-line select{ border:none; background:none; color:var(--metin-soluk); font-size:15px; font-family:var(--font-body); text-align:right; direction:rtl; }
        .form-input{ border:none; background:none; color:var(--metin); font-size:15px; font-family:var(--font-mono); text-align:right; width:110px; outline:none; }
        .form-input::placeholder{ color:var(--kenar); }

        .alert-row{ align-items:flex-start; }
        .del-btn{ background:none; border:none; color:var(--zam); font-size:14px; font-weight:600; cursor:pointer; font-family:var(--font-body); padding:2px; }

        .app-header-card{ text-align:center; padding:22px 0 6px; }
        .app-icon{ width:64px; height:64px; border-radius:16px; background:linear-gradient(135deg,var(--ikon-a,var(--motorin)) 0%,var(--ikon-b,var(--lpg)) 50%,var(--ikon-c,var(--benzin)) 100%); color:#fff; display:flex; align-items:center; justify-content:center; margin:0 auto 10px; box-shadow:0 8px 20px rgba(0,0,0,0.28); }
        .app-name{ font-size:17px; font-weight:800; color:var(--metin); font-family:var(--font-poster); line-height:1.25; }
        .app-tag{ font-size:12.5px; color:var(--metin-soluk); margin-top:3px; padding:0 24px; line-height:1.4; }
        .app-version{ font-size:11.5px; color:var(--metin-silik); margin-top:6px; font-family:var(--font-mono); }
        .hk{ display:flex; flex-direction:column; min-height:100%; padding-bottom:14px; }
        .hk-kus-ust{ height:42px; width:auto; object-fit:contain; margin:0 auto; pointer-events:none; user-select:none; flex-shrink:0; }
        .hk-surum{ font-size:12px; color:var(--metin-soluk); font-family:inherit; letter-spacing:0; white-space:nowrap; text-align:right; line-height:1.3; }
        [data-theme="win2000"] .hk-surum{ font-size:10px; letter-spacing:-0.2px; }
        [data-theme="win2000"] .large-title{ font-size:23px; letter-spacing:-0.2px; }
        [data-theme="win2000"] .tab-btn{ font-size:9px; }
        /* Win2000'in yazı tipi (Tahoma/Verdana) iOS'ta yok, sistem fontuna düşüyor;
           o sistem fontu aynı sayısal kalınlıkta diğer temaların webfontlarından
           daha kalın göründüğü için burada metinleri normale çekiyoruz. */
        [data-theme="win2000"] .large-title,
        [data-theme="win2000"] .ios-section-header,
        [data-theme="win2000"] .app-name,
        [data-theme="win2000"] .district-header,
        [data-theme="win2000"] .detail-title,
        [data-theme="win2000"] .fuel-col-price,
        [data-theme="win2000"] .ios-btn,
        [data-theme="win2000"] .sheet-header,
        [data-theme="win2000"] .seg-btn,
        [data-theme="win2000"] .mod-btn.secili,
        [data-theme="win2000"] .secenek-chip.secili,
        [data-theme="win2000"] .dil-uygula-btn,
        [data-theme="win2000"] .veri-durum,
        [data-theme="win2000"] .haber-baslik,
        [data-theme="win2000"] .haber-kaynak,
        [data-theme="win2000"] .haber-devam,
        [data-theme="win2000"] .next-change-tutar,
        [data-theme="win2000"] .next-change-beklenti-row,
        [data-theme="win2000"] .nc-gundem-baslik,
        [data-theme="win2000"] .nc-kaynak-dugme,
        [data-theme="win2000"] .nc-kaynak-satir,
        [data-theme="win2000"] .next-change-kaynak .nc-git,
        [data-theme="win2000"] .nc-teyitsiz,
        [data-theme="win2000"] .pulse-title,
        [data-theme="win2000"] .pulse-mode,
        [data-theme="win2000"] .pulse-fuel,
        [data-theme="win2000"] .pulse-price,
        [data-theme="win2000"] .leader-price,
        [data-theme="win2000"] .takip-prices,
        [data-theme="win2000"] .tg-chip,
        [data-theme="win2000"] .tg-ad2,
        [data-theme="win2000"] .tahmini-badge,
        [data-theme="win2000"] .rating-top-title,
        [data-theme="win2000"] .rating-app-name,
        [data-theme="win2000"] .uyari-baslik,
        [data-theme="win2000"] .tab-btn.active
        { font-weight:500; }
        [data-theme="win2000"] .ios-row-title,
        [data-theme="win2000"] .nav-back,
        [data-theme="win2000"] .fuel-col-label,
        [data-theme="win2000"] .piyasa-bagalam,
        [data-theme="win2000"] .rp-sekmeler button,
        [data-theme="win2000"] .del-btn,
        [data-theme="win2000"] .mod-btn,
        [data-theme="win2000"] .secenek-chip,
        [data-theme="win2000"] .form-line label,
        [data-theme="win2000"] .tab-btn
        { font-weight:400; }
        .hk-kus{ flex:1; position:relative; min-height:70px; }
        .hk-kus img{ position:absolute; top:4px; bottom:10px; left:0; right:0; margin:auto; height:calc(100% - 14px); width:auto; max-width:72%; max-height:90px; object-fit:contain; pointer-events:none; user-select:none; filter:drop-shadow(0 4px 6px rgba(0,0,0,0.22)); }
        .hk .app-version{ font-size:10.5px; margin:4px 0 0; font-weight:400; color:var(--metin-soluk); }
        .hk .app-header-card{ padding-top:4px; }
        .hk .ios-section{ margin-bottom:7px; }
        .hk .ios-section:last-of-type{ margin-bottom:0; }
        .hk .ios-section-header{ font-size:14px; padding:0 4px 4px; line-height:1.2; }
        .hk .ios-section-header.sticky{ padding-top:4px; }
        .hk .ios-row{ padding:12px 12px; }
        .hk .about-footer{ font-size:12px; line-height:1.4; padding:0 12px 2px; color:var(--metin-soluk); }
        .about-footer a{ color:inherit; text-decoration:underline; }
        .about-footer{ text-align:center; font-size:11.5px; color:var(--metin-silik); padding:4px 20px 20px; line-height:1.5; }

        .push-in{ animation: pushin .28s ease; }
        @keyframes pushin{ from{ opacity:0; transform:translateX(24px);} to{ opacity:1; transform:translateX(0);} }

        .tg{ padding:12px 0 14px; }
        .tg-chips{ display:flex; gap:6px; overflow-x:auto; padding:0 14px 12px; scrollbar-width:none; -webkit-overflow-scrolling:touch; }
        .tg-chips::-webkit-scrollbar{ display:none; }
        .tg-chip{ flex:1 1 0; min-width:0; text-align:center; font-family:var(--font-body); font-size:14px; font-weight:700; padding:11px 4px; border-radius:var(--radius-ctrl,8px); border:none; background:var(--panel-2); color:var(--metin-soluk); cursor:pointer; white-space:nowrap; }
        .tg-chip.on{ background:var(--aksan); color:var(--aksan-yazi,#fff); }
        .tg-grid{ display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; padding:0 14px; }
        .tg-tile{ position:relative; text-align:left; padding:9px; border-radius:var(--radius-ctrl,8px); border:1px solid rgba(0,0,0,0.10); cursor:pointer; -webkit-tap-highlight-color:transparent; }
        .tg-tile.sel{ box-shadow:0 0 0 2px var(--aksan); }
        .tg-kart{ display:flex; flex-direction:column; gap:8px; padding:9px 10px; border-radius:calc(var(--radius-ctrl,8px) - 2px); background:var(--panel); }
        .tg-ad2{ font-size:12.5px; font-weight:700; line-height:1.2; }
        .tg-noktalar{ display:flex; align-items:center; gap:5px; }
        .tg-noktalar i{ width:12px; height:12px; border-radius:50%; display:block; }
        .tg-noktalar b{ margin-left:auto; width:22px; height:8px; border-radius:4px; display:block; }
        .tg-tik{ position:absolute; top:-6px; right:-6px; width:20px; height:20px; border-radius:50%; background:var(--aksan); color:var(--aksan-yazi,#fff); display:flex; align-items:center; justify-content:center; }
        .tg-tik svg{ width:12px; height:12px; }
        .tab-bar{ background:var(--tabbar-bg); backdrop-filter:blur(20px); -webkit-backdrop-filter:blur(20px); border-top:0.5px solid var(--kenar); display:flex; flex-shrink:0; padding-top:6px; position:relative; }
        .tab-btn{ flex:1; background:none; border:none; display:flex; flex-direction:column; align-items:center; gap:2px; color:var(--metin-soluk); font-size:10px; font-weight:500; padding-bottom:18px; cursor:pointer; font-family:var(--font-body); transition:color .22s ease, transform .12s ease; -webkit-tap-highlight-color:transparent; touch-action:manipulation; }
        .tab-btn:active{ transform:scale(0.88); opacity:0.75; }
        .tab-btn svg{ width:24px; height:24px; transition:transform .32s cubic-bezier(.34,1.56,.64,1), color .22s ease; }
        .tab-btn.active{ color:var(--aksan); font-weight:700; }
        .tab-btn.active svg{ transform:scale(1.1); }
        .tab-btn span{ transition:transform .22s cubic-bezier(.34,1.56,.64,1); }
        .tab-btn.active span{ transform:scale(1.03); }
        @keyframes hhZip{0%{transform:translateY(0) scale(1)}30%{transform:translateY(-8px) scale(1.12,.92)}55%{transform:translateY(0) scale(.92,1.1)}75%{transform:translateY(-3px) scale(1.03)}100%{transform:none}}
        @keyframes hhSal{0%,100%{transform:rotate(0)}20%{transform:rotate(-16deg)}40%{transform:rotate(13deg)}60%{transform:rotate(-8deg)}80%{transform:rotate(4deg)}}
        @keyframes hhNab{0%,100%{transform:scale(1)}50%{transform:scale(1.14)}}
        @keyframes hhYay{0%{transform:scale(.7)}45%{transform:scale(1.22)}70%{transform:scale(.95)}100%{transform:scale(1)}}
        @keyframes hhHal{0%{transform:scale(.6);opacity:.55}100%{transform:scale(1.7);opacity:0}}
        @keyframes hhPil{0%{transform:scale(1)}40%{transform:scale(1.12,1.06)}100%{transform:scale(1)}}
        .hh-pil{animation:hhPil .46s cubic-bezier(.34,1.4,.5,1)}
        .hh-ic{position:relative;display:flex;flex-direction:column;align-items:center;gap:2px}
        .hh-g{display:flex;align-items:center;justify-content:center;height:24px}
        .hh-zip.hh-go .hh-g{animation:hhZip .55s cubic-bezier(.3,1.4,.5,1)}
        .hh-sal.hh-go .hh-g{animation:hhSal .6s ease-in-out;transform-origin:50% 80%}
        .hh-nab.hh-on .hh-g{animation:hhNab 1.6s ease-in-out infinite}
        .hh-yay.hh-go .hh-g{animation:hhYay .5s cubic-bezier(.3,1.6,.5,1)}
        .hh-yay.hh-go::after{content:"";position:absolute;left:50%;top:12px;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;border:2px solid currentColor;opacity:0;animation:hhHal .55s ease-out forwards;pointer-events:none}
        @media (prefers-reduced-motion:reduce){.hh-g,.hh-ic::after,.hh-pil{animation:none!important}}
        .home-indicator{ position:absolute; bottom:7px; left:50%; transform:translateX(-50%); width:134px; height:5px; background:var(--metin); border-radius:3px; opacity:0.9; pointer-events:none; }

        .sheet-overlay{ position:absolute; inset:0; background:rgba(0,0,0,0); pointer-events:none; transition:background .32s ease; display:flex; align-items:flex-end; z-index:10; }
        .sheet-overlay.open{ background:rgba(0,0,0,0.4); pointer-events:auto; transition-duration:.45s; }
        .sheet{ width:100%; max-height:82%; background:var(--sayfa); border-radius:14px 14px 0 0; display:flex; flex-direction:column; transform:translate3d(0,100%,0); transition:transform .34s cubic-bezier(.4,0,.6,1); will-change:transform; box-shadow:0 -6px 30px rgba(0,0,0,0.18); }
        .sheet-overlay.open .sheet{ transform:translate3d(0,0,0); transition:transform .5s cubic-bezier(.32,.72,0,1); }
        .sheet-grabber, .sheet-header{ touch-action:none; }
        .sheet-grabber{ width:36px; height:5px; background:var(--panel-3); border-radius:3px; margin:9px auto 4px; }
        .sheet-header{ position:relative; font-size:17px; font-weight:800; text-align:center; padding:6px 72px 10px; color:var(--aksan); font-family:var(--font-poster); }
        .ios-search{ display:flex; align-items:center; gap:6px; background:var(--panel-2); border-radius:var(--radius-ctrl,8px); padding:8px 10px; margin:0 16px 10px; color:var(--metin-soluk); }
        .ios-search input{ border:none; background:none; outline:none; font-size:15px; width:100%; color:var(--metin); font-family:var(--font-body); }
        .ios-search.district-search{ margin:0 0 12px; }
        .search-hint{ font-size:12.5px; color:var(--metin-soluk); padding:0 4px 8px; }
        .sheet-list{ overflow-y:auto; padding:0 16px 26px; }
        .check-icon{ color:var(--aksan); }
        .theme-row-left{ display:flex; align-items:center; gap:11px; }
        .theme-swatch{ display:flex; width:26px; height:26px; border-radius:8px; overflow:hidden; flex-shrink:0; border:1px solid rgba(0,0,0,0.08); }
        .palet-baslik{ display:flex; align-items:center; justify-content:space-between; width:100%; background:none; border:none; margin:0; cursor:pointer; text-align:left; box-sizing:border-box; }
        .palet-baslik-sag{ display:flex; align-items:center; gap:8px; }
        .accent-dot.palet-mini{ width:16px; height:16px; }
        .palet-ok{ width:16px; height:16px; transition:transform .2s ease; }
        .palet-ok.acik{ transform:rotate(180deg); }
        .palet-kart{ padding:12px; }
        .palet-grid{ display:grid; grid-template-columns:repeat(8, 1fr); gap:6px; }
        .palet-hucre{ aspect-ratio:1; border-radius:10px; border:1px solid rgba(0,0,0,0.12); padding:0; cursor:pointer; display:flex; align-items:center; justify-content:center; -webkit-tap-highlight-color:transparent; }
        .palet-hucre:active{ transform:scale(.92); }
        .palet-hucre.secili{ outline:2px solid var(--metin); outline-offset:2px; }
        .palet-tik{ width:16px; height:16px; color:#fff; filter:drop-shadow(0 0 2px rgba(0,0,0,0.7)); }
        .accent-dot{ width:22px; height:22px; border-radius:50%; flex-shrink:0; border:1px solid rgba(0,0,0,0.08); }
        .theme-swatch span{ flex:1; }
        .empty{ text-align:center; color:var(--metin-soluk); font-size:13px; padding:24px 0; }
        .fiyat-durum{ display:flex; flex-direction:column; align-items:center; justify-content:center; gap:14px; padding:80px 24px; text-align:center; }
        .fiyat-durum-text{ color:var(--metin-soluk); font-size:14px; }
        .fiyat-durum-spinner{ width:28px; height:28px; border-radius:50%; border:3px solid var(--kenar); border-top-color:var(--aksan); animation:fiyat-spin 0.8s linear infinite; }
        @keyframes fiyat-spin{ to{ transform:rotate(360deg); } }

        .rating-sheet{ max-height:92%; padding-bottom:20px; }
        .rating-top{ display:flex; align-items:center; justify-content:space-between; padding:10px 14px 4px; }
        .sheet{ position:relative; }
        .sheet-list{ padding-bottom:88px; }
        .sheet-tamam{ position:absolute; right:16px; bottom:18px; width:54px; height:54px; border-radius:50%; background:var(--aksan); color:var(--aksan-yazi,#fff); border:none; box-shadow:0 6px 16px rgba(0,0,0,0.28); display:flex; align-items:center; justify-content:center; cursor:pointer; z-index:3; padding:0; -webkit-tap-highlight-color:transparent; transition:transform .12s ease; }
        .sheet-tamam:active{ transform:scale(.92); }
        .sheet-tamam-ikon{ width:26px; height:26px; color:var(--aksan-yazi,#fff); stroke-width:3; }
        .renk-grid{ display:grid; grid-template-columns:1fr 1fr; gap:10px; }
        .renk-kart{ display:flex; align-items:center; gap:10px; padding:9px 12px; background:var(--panel); border:var(--card-border); border-radius:10px; cursor:pointer; font-family:var(--font-body); font-size:15px; color:var(--metin); position:relative; text-align:left; -webkit-tap-highlight-color:transparent; }
        .renk-kart:active{ transform:scale(.97); }
        .renk-kart.secili{ outline:2px solid var(--aksan); outline-offset:-2px; }
        .renk-nokta{ width:26px; height:26px; border-radius:50%; flex-shrink:0; border:1px solid rgba(0,0,0,0.1); }
        .renk-tik{ position:absolute; top:50%; right:8px; margin-top:-9px; width:18px; height:18px; border-radius:50%; background:var(--aksan); display:flex; align-items:center; justify-content:center; }
        .renk-tik svg{ width:11px; height:11px; color:var(--aksan-yazi,#fff); stroke-width:3.2; }
        .rp-sekmeler{ display:flex; background:var(--panel-2); border-radius:var(--radius-ctrl,8px); padding:3px; gap:2px; }
        .rp-sekmeler button{ flex:1; border:none; background:none; padding:9px 0; border-radius:10px; font-size:14px; font-weight:600; color:var(--metin); cursor:pointer; font-family:var(--font-body); }
        .rp-sekmeler button.on{ background:var(--panel); box-shadow:0 1px 4px rgba(0,0,0,0.14); }
        .rp-satir{ margin-top:16px; }
        .rp-etiket{ font-size:12px; font-weight:700; color:var(--metin-soluk); letter-spacing:.04em; margin-bottom:6px; }
        .rp-sira{ display:flex; align-items:center; gap:12px; }
        .rs{ -webkit-appearance:none; appearance:none; flex:1; min-width:0; height:28px; border-radius:14px; outline:none; margin:0; border:none; }
        .rs::-webkit-slider-thumb{ -webkit-appearance:none; width:28px; height:28px; border-radius:50%; background:transparent; border:3px solid #fff; box-shadow:0 1px 5px rgba(0,0,0,0.4); }
        .rp-sayi{ width:58px; text-align:center; background:var(--panel); border-radius:14px; padding:7px 0; font-size:17px; font-family:var(--font-mono); color:var(--metin); }
        .rp-alt{ display:flex; align-items:center; gap:10px; margin-top:22px; }
        .rp-onizleme{ width:46px; height:46px; border-radius:14px; flex-shrink:0; border:1px solid rgba(0,0,0,0.12); }
        .rp-hex-et{ flex:1; font-size:13px; color:var(--metin-soluk); }
        .rp-hex{ width:96px; text-align:center; background:var(--panel); border:none; border-radius:14px; padding:9px 0; font-size:16px; font-family:var(--font-mono); color:var(--metin); }
        .secenek-not{ font-size:13px; color:var(--metin-soluk); padding:0 4px 10px; line-height:1.4; font-family:var(--font-body); }
        .chip-satir{ display:flex; flex-wrap:wrap; gap:8px; }
        .secenek-chip{ display:inline-flex; align-items:center; gap:7px; padding:9px 14px 9px 11px; border-radius:var(--radius-ctrl,8px); background:transparent; border:1px solid var(--kenar); color:var(--metin); font-family:var(--font-body); font-size:14px; font-weight:500; cursor:pointer; -webkit-tap-highlight-color:transparent; transition:background .2s ease, color .2s ease, border-color .2s ease, transform .12s ease; }
        .secenek-chip:active{ transform:scale(.95); }
        .secenek-chip.secili{ background:var(--aksan); border-color:var(--aksan); color:var(--aksan-yazi,#fff); font-weight:700; box-shadow:0 4px 12px rgba(0,0,0,0.16); }
        .ca{ position:relative; display:inline-flex; align-items:center; justify-content:center; width:20px; height:20px; }
        .ca-zip.go svg{ animation:hhZip .55s cubic-bezier(.3,1.4,.5,1); }
        .ca-sal.go svg{ animation:hhSal .6s ease-in-out; transform-origin:50% 80%; }
        .ca-nab.on svg{ animation:hhNab 1.6s ease-in-out infinite; }
        .ca-yay.go svg{ animation:hhYay .5s cubic-bezier(.3,1.6,.5,1); }
        .ca-yay.go::after{ content:""; position:absolute; left:50%; top:50%; width:20px; height:20px; margin:-10px 0 0 -10px; border-radius:50%; border:1.5px solid currentColor; opacity:0; animation:hhHal .55s ease-out forwards; pointer-events:none; }
        .secenek-aciklama{ margin:12px 4px 4px; padding:10px 12px; border:1px solid var(--kenar); border-radius:var(--radius-ctrl,8px); font-size:13px; line-height:1.45; color:var(--metin-soluk); font-family:var(--font-body); }
        .sheet-kapat{ display:inline-flex; align-items:center; justify-content:center; width:52px; height:30px; border-radius:var(--radius-ctrl,8px); background:var(--panel-2); border:1px solid var(--kenar); color:var(--metin); cursor:pointer; padding:0; flex-shrink:0; transition:transform .12s ease, background .12s ease; -webkit-tap-highlight-color:transparent; }
        .sheet-kapat:active{ transform:scale(.93); background:var(--panel-3); }
        .sheet-header .sheet-kapat{ position:absolute; right:14px; top:5px; }
        .rating-close{ background:var(--panel-2); border:none; border-radius:50%; width:30px; height:30px; display:flex; align-items:center; justify-content:center; color:var(--metin); cursor:pointer; }
        .rating-top-title{ font-size:16px; font-weight:800; color:var(--aksan); font-family:var(--font-poster); }
        .rating-send{ background:var(--aksan); border:none; border-radius:50%; width:34px; height:34px; display:flex; align-items:center; justify-content:center; color:var(--aksan-yazi,#fff); cursor:pointer; }
        .rating-app-row{ display:flex; align-items:center; gap:12px; padding:16px; }
        .rating-app-icon{ width:52px; height:52px; border-radius:13px; background:linear-gradient(135deg,var(--ikon-a,var(--motorin)) 0%,var(--ikon-b,var(--lpg)) 50%,var(--ikon-c,var(--benzin)) 100%); color:#fff; display:flex; align-items:center; justify-content:center; }
        .rating-app-name{ font-size:14.5px; font-weight:800; color:var(--metin); font-family:var(--font-poster); line-height:1.25; }
        .rating-app-tag{ font-size:12px; color:var(--metin-soluk); margin-top:2px; }
        .rating-stars-label{ font-size:13px; color:var(--metin-soluk); padding:6px 16px 0; }
        .rating-stars{ display:flex; gap:10px; padding:10px 16px 16px; }
        .star-btn{ background:none; border:none; color:var(--kenar); padding:0; cursor:pointer; }
        .star-btn.on{ color:var(--benzin); }
        .rating-fields{ margin:0 16px; }
        .rating-input{ width:100%; box-sizing:border-box; border:none; outline:none; background:none; color:var(--metin); font-size:15px; font-family:var(--font-body); padding:2px 0; }
        .rating-textarea{ resize:vertical; min-height:96px; line-height:1.5; padding:10px 0; }

        .toast{ position:absolute; bottom:96px; left:50%; transform:translateX(-50%); background:var(--vurgu-panel); color:var(--vurgu-panel-metin); font-size:13px; font-weight:500; padding:10px 16px; border-radius:12px; z-index:20; white-space:nowrap; box-shadow:0 8px 20px rgba(0,0,0,0.25); }
      `}</style>

      <div className="phone">
        <div className="nav-bar">
          {showBack ? (
            <div className="nav-bar-row">
              <button className="nav-back" onClick={backAction}><Icon.back /> {backLabel}</button>
            </div>
          ) : (
            <div className="title-row">
              <div className="large-title">{titleText}</div>
              {tab === "hakkinda" && (
                <img className="hk-kus-ust" src={hudhudKus} alt="Hudhud" draggable={false} />
              )}
            </div>
          )}
        </div>

        <div className="content-scroll" ref={scrollRef}>
          {ready && body}
        </div>

        <TabBar haberlerAcik={haberlerAcik} hareket={hareket} menuStil={menuStil} accent={accentHex(accent, ozelRenk)} tab={tab} setTab={(t) => {
          // Açık sekmeye ikinci kez basılınca liste en üste kayar (iOS alışkanlığı)
          if (t === tab && scrollRef.current) scrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
          setTab(t); setSelectedDistrict(null); setAboutSub(null);
        }} />

        <CityPicker open={pickerOpen} current={selectedIl} onClose={() => setPickerOpen(false)} onSelect={setSelectedIl} />
        <DistrictSheet open={!!selectedDistrict} d={selectedDistrict} favorites={favorites} toggleFav={toggleFav} onClose={() => setSelectedDistrict(null)} />
        <ThemePicker open={themePickerOpen} current={theme} onClose={() => setThemePickerOpen(false)} onSelect={changeTheme} accent={accent} onSelectAccent={changeAccent} ozelRenk={ozelRenk} onSelectOzel={changeOzelRenk} hareket={hareket} menuStil={menuStil} onAnim={sekmeAnimKaydet} mod={mod} onMod={modDegistir} />
        <DilPicker open={dilPickerOpen} onClose={() => setDilPickerOpen(false)} />
        <YaziStiliPicker open={yaziStiliPickerOpen} current={yaziStili} onClose={() => setYaziStiliPickerOpen(false)} onSelect={changeYaziStili} />
        <Toast message={toast} />
      </div>
    </div>
  );
}

class HataSiniri extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hataVar: false };
  }
  static getDerivedStateFromError() {
    return { hataVar: true };
  }
  componentDidCatch(hata, bilgi) {
    var mesaj = (hata && hata.message) || String(hata);
    var yigin = (hata && hata.stack) || "";
    var bilesenYigin = (bilgi && bilgi.componentStack) || "";
    if (window.hataGoster) {
      window.hataGoster(
        "UYGULAMA ÇÖKTÜ (render sırasında):",
        mesaj + "\n\n" + yigin + "\n\n--- Bileşen yığını ---\n" + bilesenYigin
      );
    }
  }
  render() {
    if (this.state.hataVar) return null;
    return this.props.children;
  }
}

const kokEleman = document.getElementById("root");
ReactDOM.createRoot(kokEleman).render(
  <HataSiniri>
    <App />
  </HataSiniri>
);
