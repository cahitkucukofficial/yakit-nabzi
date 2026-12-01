#!/usr/bin/env node
/**
 * fetch-epdk-fiyat.js
 * ---------------------------------------------------------------------
 * Turkiye genelinde il bazinda akaryakit fiyatlarini DOGRUDAN EPDK'nin
 * resmi sorgulama sayfasindan (bildirim.epdk.gov.tr) ceker.
 *
 * Bu sayfa basit bir REST/JSON API degil, eski tip bir form (JSF)
 * oldugu icin gercek bir tarayici (Puppeteer/headless Chrome) ile
 * "Baslangic/Bitis Tarihi gir -> Sorgula -> Raporu Indir" adimlari
 * otomatik tekrarlanir, sonra inen .xls dosyasi ayristirilir.
 *
 * Cikti: ./fiyatlar.json (uygulamanin FIYAT_JSON_URL ile cektigi dosya)
 * ---------------------------------------------------------------------
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const puppeteer = require("puppeteer");
const XLSX = require("xlsx");

const EPDK_PETROL_URL = "https://bildirim.epdk.gov.tr/bildirim-portal/faces/pages/tarife/petrol/illereGorePetrolAkaryakitFiyatSorgula.xhtml";
const EPDK_LPG_URL = "https://bildirim.epdk.gov.tr/bildirim-portal/faces/pages/tarife/lpg/illereGoreLPGFiyatSorgula.xhtml";
// EPDK'nin resmi GUNLUK BULTEN'i - il/ilce bazli DEGIL, tek bir rapor tarihiyle
// sorgulanan, sonucu ayni sayfada AJAX ile tabloya basilan bir sayfa. EPDK'nin
// kendi tanimina gore bu, "ilgili dagitici lisansi sahiplerince, Istanbul Ili
// Avrupa Yakasi'nda bulunan bayileri adina beyan edilmis fiyatlarin
// ortalamasidir" - yani DUZ 81 il ortalamasi DEGIL, ama sektorde ve basinda
// "ulusal referans fiyat" olarak yaygin sekilde kullanilan resmi EPDK rakami.
const EPDK_BULTEN_URL = "https://bildirim.epdk.gov.tr/bildirim-portal/faces/pages/tarife/petrol/yonetim/bultenSorgula.xhtml";
const CIKTI_YOLU = path.join(process.cwd(), "fiyatlar.json");
const MAKS_GECMIS = 14;

function tarihGGAAYYYY(gunFarki) {
  // ONEMLI: GitHub Actions sunuculari UTC kullanir. Turkiye (UTC+3) ile arada
  // fark oldugu icin, gece saatlerinde new Date().getDate() yanlis (bir onceki)
  // gunu dondurebilir. Bunun onune gecmek icin tarihi acikca Europe/Istanbul
  // saat dilimine gore hesapliyoruz. gunFarki negatifse gecmis bir gunu verir.
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + (gunFarki || 0));
  const formatter = new Intl.DateTimeFormat("tr-TR", {
    timeZone: "Europe/Istanbul",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  const parcalar = formatter.formatToParts(d);
  const gg = parcalar.find((p) => p.type === "day").value;
  const aa = parcalar.find((p) => p.type === "month").value;
  const yyyy = parcalar.find((p) => p.type === "year").value;
  return gg + "." + aa + "." + yyyy;
}

function bugunTarihGGAAYYYY() {
  return tarihGGAAYYYY(0);
}

// EPDK bazen "bugunun" verisini henuz yayinlamamis oluyor (bildirimler gun
// icinde/ertesi gun tamamlaniyor olabilir). Bu yuzden sorguyu tek gun yerine
// SON 3 GUNLUK bir aralikla yapiyoruz, sonra veri islerken her il/yakit icin
// o araliktaki EN GUNCEL tarihi otomatik seciyoruz - "bugun" bossa sessizce
// "dun"e, o da bossa "evvelsi gune" duser.
const SORGU_ARALIGI_GUN = 3;

/* ---------- buyuk/ulusal dagitici filtresi ----------
   Bazi illerde EPDK'ya sadece kucuk/bolgesel tek bir firma bildirim yapiyor
   ve bu firmanin fiyati gercek rekabetci piyasayi yansitmayabilir (LPG'de
   gozlemlendi). Bu yuzden, bir ildeki satirlar arasinda bilinen buyuk/ulusal
   marka(lar) varsa medyani SADECE onlardan hesapliyoruz; hic yoksa (o ilde
   sadece kucuk/bolgesel firma bildirim yapmissa) elimizdeki tum satirlari
   kullanmaya devam ediyoruz - veri kaybetmemek icin.
   Anahtar kelime esleme kullaniliyor (sirket unvanlari "ANONIM SIRKETI" gibi
   eklerle uzun oldugu icin), buyuk/kucuk harf ve Turkce karakter farki
   onemsiz olacak sekilde. */
const BUYUK_DAGITICI_ANAHTAR_KELIMELERI = {
  benzin: ["SHELL", "OPET", "BP ", "PETROL OFISI", "TP PETROL", "AYTEMIZ", "TOTAL", "ALPET", "GO ENERJI", "LUKOIL", "MOIL"],
  motorin: ["SHELL", "OPET", "BP ", "PETROL OFISI", "TP PETROL", "AYTEMIZ", "TOTAL", "ALPET", "GO ENERJI", "LUKOIL", "MOIL"],
  lpg: ["AYGAZ", "IPRAGAZ", "MILANGAZ", "TOTALGAZ", "TOTAL GAZ", "BP GAZ", "ALGAZ", "LIPET", "ENERYA", "YESILGAZ"],
};

function metniSadelestir(ad) {
  return String(ad || "")
    .toLocaleUpperCase("tr-TR")
    .replace(/İ/g, "I").replace(/I/g, "I")
    .replace(/Ç/g, "C").replace(/Ğ/g, "G").replace(/Ö/g, "O").replace(/Ş/g, "S").replace(/Ü/g, "U");
}

function buyukDagiticiMi(firmaAdi, yakitTuru) {
  const sade = metniSadelestir(firmaAdi);
  const anahtarlar = BUYUK_DAGITICI_ANAHTAR_KELIMELERI[yakitTuru] || [];
  return anahtarlar.some((k) => sade.includes(metniSadelestir(k)));
}

function bekle(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ---------- EPDK'nin il isimlerini bizim ILCE_MAP anahtarlarimizla eslestirme ----------
   EPDK raporunda il isimleri TAMAMEN BUYUK HARF (orn. "AFYONKARAHISAR"), bizim
   ILCE_MAP'te ise Turkce ilk-harf-buyuk format (orn. "Afyonkarahisar"). */
function ilAdiniNormalize(ad) {
  const harfler = { İ: "i", I: "ı", Ç: "ç", Ğ: "ğ", Ö: "ö", Ş: "ş", Ü: "ü" };
  // Once buyuk harften normal Turkce kucuk harfe cevir, sonra ilk harfi buyut.
  let kucuk = ad
    .split("")
    .map((h) => {
      if (h === "İ") return "i";
      if (h === "I") return "ı";
      return h.toLocaleLowerCase("tr-TR");
    })
    .join("");
  return kucuk.charAt(0).toLocaleUpperCase("tr-TR") + kucuk.slice(1);
}

async function xlsIndir(sayfa, indirmeKlasoru) {
  const client = await sayfa.createCDPSession();
  await client.send("Page.setDownloadBehavior", {
    behavior: "allow",
    downloadPath: indirmeKlasoru,
  });

  // "Raporu Indir" butonuna metne gore tikla (id bilinmiyor, metinle arastir).
  const butonlar = await sayfa.$$("xpath/" + "//*[contains(text(), 'Raporu') and contains(text(), 'ndir')]");
  if (!butonlar.length) throw new Error("'Raporu Indir' butonu bulunamadi.");
  await butonlar[0].click();

  // Dosyanin inmesini bekle (en fazla 30 sn).
  // Petrol raporu buyuk (35.000+ satir) oldugundan sunucunun hazirlayip
  // indirmeye baslamasi uzun surebilir; LPG'ye gore cok daha comert bir
  // zaman asimi veriyoruz (2 dakika).
  const zamanAsimi = Date.now() + 120000;
  let dosyaAdi = null;
  while (Date.now() < zamanAsimi) {
    const dosyalar = fs.readdirSync(indirmeKlasoru).filter((f) => !f.endsWith(".crdownload"));
    if (dosyalar.length) {
      dosyaAdi = dosyalar[0];
      break;
    }
    await bekle(500);
  }
  if (!dosyaAdi) throw new Error("Rapor dosyasi indirilemedi (zaman asimi).");
  return path.join(indirmeKlasoru, dosyaAdi);
}

async function sayfayiSorgulaVeIndir(browser, url, indirmeKlasoru, baslangicTarih, bitisTarih, hataAyiklamaAdi) {
  const sayfa = await browser.newPage();
  try {
    await sayfa.setViewport({ width: 1280, height: 900 });
    console.log("Aciliyor: " + url);
    await sayfa.goto(url, { waitUntil: "networkidle2", timeout: 60000 });

    // Index'e degil, kutunun yanindaki etiket metnine gore bul - sayfada aralarda
    // gizli/baska metin kutulari (ornegin ozel acilir menu bilesenleri) olsa bile
    // saglam calisir.
    async function etiketeGoreTarihKutusuBul(etiket) {
      const elemanlar = await sayfa.$$("xpath/" + "//*[contains(text(), '" + etiket + "')]/following::input[1]");
      if (!elemanlar.length) throw new Error("'" + etiket + "' etiketine ait kutu bulunamadi.");
      return elemanlar[0];
    }

    const baslangicKutusu = await etiketeGoreTarihKutusuBul("Başlangıç Tarihi");
    const bitisKutusu = await etiketeGoreTarihKutusuBul("Bitiş Tarihi");

    await baslangicKutusu.click({ clickCount: 3 });
    await baslangicKutusu.type(baslangicTarih, { delay: 30 });
    // Baslangic'ta bir takvim acilmis olabilir - baska bir yere tiklayip kapat.
    await sayfa.keyboard.press("Escape").catch(() => {});
    await bekle(400);

    // Bitis Tarihi kutusu iki farkli sekilde calisabilir:
    //  A) Duz metin kutusu (LPG sayfasi gibi) - direkt yazilabilir.
    //  B) Tiklaninca acilan bir takvim widget'i (Petrol sayfasi gibi) -
    //     yazi kabul etmez, gunun uzerine TIKLAMAK gerekir.
    // Once takvim varsa gunu tiklamayi deniyoruz; yoksa yazma yontemine geciyoruz.
    const gunSayisi = String(parseInt(bitisTarih.split(".")[0], 10));

    async function takvimdenGunuTikla() {
      const gunLinkleri = await sayfa.$$("xpath/" + "//a[normalize-space(text())='" + gunSayisi + "']");
      if (gunLinkleri.length) {
        await gunLinkleri[0].click();
        return true;
      }
      const gunHucreleri = await sayfa.$$("xpath/" + "//td[normalize-space(text())='" + gunSayisi + "']");
      if (gunHucreleri.length) {
        await gunHucreleri[0].click();
        return true;
      }
      return false;
    }

    await bitisKutusu.click({ clickCount: 3 });
    await bekle(400);

    const takvimdenSecildi = await takvimdenGunuTikla();
    if (takvimdenSecildi) {
      console.log("Bitis Tarihi takvimden secildi (gun: " + gunSayisi + ").");
      await bekle(400);
    } else {
      console.log("Takvimde tiklanacak gun bulunamadi, duz yazma yontemine geciliyor.");
      await bitisKutusu.click({ clickCount: 3 });
      await bitisKutusu.type(bitisTarih, { delay: 30 });
      await bekle(300);
    }

    // Guvenlik icin: Bitis kutusunun gercekten dogru degeri tasidigini dogrula.
    const bitisDegeri = await sayfa.evaluate((el) => el.value, bitisKutusu);
    if (bitisDegeri !== bitisTarih) {
      console.log("Bitis Tarihi hala yanlis (" + bitisDegeri + "), DOM uzerinden zorla duzeltiliyor...");
      await sayfa.evaluate(
        (el, deger) => {
          el.value = deger;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          el.dispatchEvent(new Event("blur", { bubbles: true }));
        },
        bitisKutusu,
        bitisTarih
      );
      await bekle(300);
    }

    const sorgulamadanOncekiBaslangic = await sayfa.evaluate((el) => el.value, baslangicKutusu);
    const sorgulamadanOncekiBitis = await sayfa.evaluate((el) => el.value, bitisKutusu);
    console.log("Sorgula'ya basmadan hemen once - Baslangic: " + sorgulamadanOncekiBaslangic + " | Bitis: " + sorgulamadanOncekiBitis);

    const sorgulaButon = await sayfa.$$("xpath/" + "//*[contains(text(), 'Sorgula')]");
    if (!sorgulaButon.length) throw new Error("'Sorgula' butonu bulunamadi.");
    await sorgulaButon[0].click();
    await sayfa.waitForNetworkIdle({ idleTime: 1000, timeout: 60000 }).catch(() => {});
    await bekle(2000);

    // Sorgu sonrasi ekranda "Kayit Bulunamadi" mi yoksa gercek tablo mu var - logla.
    const sayfaMetni = await sayfa.evaluate(() => document.body.innerText).catch(() => "");
    const kayitYok = sayfaMetni.includes("Kayıt Bulunamadı") || sayfaMetni.includes("Kayit Bulunamadi");
    console.log((hataAyiklamaAdi || url) + " - sorgu sonucu: " + (kayitYok ? "KAYIT BULUNAMADI (bos sonuc)" : "veri var gibi gorunuyor"));

    // Sorgula sonrasi ekran goruntusu - her zaman al, sorun cikarsa repo'ya commit'lenip incelenebilir.
    if (hataAyiklamaAdi) {
      try {
        await sayfa.screenshot({ path: path.join(process.cwd(), "debug-" + hataAyiklamaAdi + "-sorgu.png") });
      } catch (ssErr) { console.error("Ekran goruntusu alinamadi: " + ssErr.message); }
    }

    console.log("Rapor indiriliyor: " + url);
    const dosyaYolu = await xlsIndir(sayfa, indirmeKlasoru);
    console.log("Indirildi: " + dosyaYolu);
    return dosyaYolu;
  } catch (hata) {
    if (hataAyiklamaAdi) {
      try {
        await sayfa.screenshot({ path: path.join(process.cwd(), "debug-" + hataAyiklamaAdi + "-hata.png") });
        console.log("Hata ekran goruntusu kaydedildi: debug-" + hataAyiklamaAdi + "-hata.png");
      } catch (ssErr) { console.error("Hata ekran goruntusu alinamadi: " + ssErr.message); }
    }
    throw hata;
  } finally {
    await sayfa.close();
  }
}

// ---------- Ulusal bulten sorgusu (bultenSorgula.xhtml) ----------
// Petrol/LPG per-il sayfalarindan farkli: TEK bir "Rapor Tarihi" alani var,
// sonuc ayni sayfada bir tabloya AJAX ile basiliyor (indirme yok). O yuzden
// xlsIndir kullanmiyoruz; sonucu sayfa metninden (innerText) regex ile okuyoruz.
async function bultenSorgula(browser, gunFarki, hataAyiklamaAdi) {
  const sayfa = await browser.newPage();
  try {
    await sayfa.setViewport({ width: 1280, height: 900 });
    await sayfa.goto(EPDK_BULTEN_URL, { waitUntil: "networkidle2", timeout: 60000 });

    const elemanlar = await sayfa.$$("xpath/" + "//*[contains(text(), 'Rapor Tarihi')]/following::input[1]");
    if (!elemanlar.length) throw new Error("'Rapor Tarihi' kutusu bulunamadi.");
    const tarihKutusu = elemanlar[0];

    const hedefTarih = tarihGGAAYYYY(gunFarki);
    const gunSayisi = String(parseInt(hedefTarih.split(".")[0], 10));

    await tarihKutusu.click({ clickCount: 3 });
    await bekle(300);

    // Once takvimden gunu tiklamayi dene (petrol/illereGore sayfalarindaki
    // "Bitis Tarihi" davranisinin ayni PrimeFaces bileseni) - olmazsa yazarak dene.
    async function takvimdenGunuTikla() {
      const gunLinkleri = await sayfa.$$("xpath/" + "//a[normalize-space(text())='" + gunSayisi + "']");
      if (gunLinkleri.length) { await gunLinkleri[0].click(); return true; }
      const gunHucreleri = await sayfa.$$("xpath/" + "//td[normalize-space(text())='" + gunSayisi + "']");
      if (gunHucreleri.length) { await gunHucreleri[0].click(); return true; }
      return false;
    }

    const takvimdenSecildi = await takvimdenGunuTikla();
    if (!takvimdenSecildi) {
      await tarihKutusu.click({ clickCount: 3 });
      await tarihKutusu.type(hedefTarih, { delay: 30 });
      await sayfa.keyboard.press("Escape").catch(() => {});
    }
    await bekle(400);

    const sorgulaButon = await sayfa.$$("xpath/" + "//*[contains(text(), 'Sorgula')]");
    if (!sorgulaButon.length) throw new Error("'Sorgula' butonu bulunamadi (bulten sayfasi).");
    await sorgulaButon[0].click();
    await sayfa.waitForNetworkIdle({ idleTime: 1000, timeout: 60000 }).catch(() => {});
    await bekle(2000);

    if (hataAyiklamaAdi) {
      try {
        await sayfa.screenshot({ path: path.join(process.cwd(), "debug-" + hataAyiklamaAdi + "-sorgu.png") });
      } catch (ssErr) { console.error("Ekran goruntusu alinamadi: " + ssErr.message); }
    }

    const metin = await sayfa.evaluate(() => document.body.innerText).catch(() => "");
    if (metin.includes("Kayıt Bulunamadı") || metin.includes("Kayit Bulunamadi") || !metin.trim()) {
      console.log("Bulten (" + hedefTarih + "): kayit yok / bos sonuc.");
      return null;
    }

    function fiyatBul(regex) {
      const eslesme = metin.match(regex);
      return eslesme ? parseFloat(eslesme[1].replace(",", ".")) : null;
    }
    // Turkce ondalik virgul kullanir (orn. "67,13"); binlik ayraci beklenmiyor
    // (fiyatlar hep < 1000 TL), o yuzden basit \d+,\d{2} yeterli.
    const benzin = fiyatBul(/Kurşunsuz\s*Benzin\s*95[^\d]*?(\d+,\d{2})/i);
    const motorin = fiyatBul(/(?<!Bio ?dizel\s)\bMotorin\b(?!\s*\()[^\d]*?(\d+,\d{2})/i);
    const lpg = fiyatBul(/Otogaz[^\d]*?(\d+,\d{2})/i);

    if (benzin === null && motorin === null && lpg === null) {
      console.log("Bulten (" + hedefTarih + "): sayfa doldu ama fiyat kalibi eslesmedi - selector/format degismis olabilir.");
      // Sayfanin gercek metnini (en azindan bir kismini) log'a basalim ki
      // regex'i gercek formata gore duzeltebilelim - simdiye kadar bunu
      // tahmin ediyorduk, artik gercegini gorecegiz.
      const temizMetin = metin.replace(/\s+/g, " ").trim();
      console.log("Bulten (" + hedefTarih + ") HAM METIN (ilk 3000 karakter): " + temizMetin.slice(0, 3000));
      return null;
    }
    console.log("Bulten (" + hedefTarih + "): benzin=" + benzin + " motorin=" + motorin + " lpg=" + lpg);
    return { benzin, motorin, lpg, tarih: hedefTarih };
  } catch (hata) {
    if (hataAyiklamaAdi) {
      try {
        await sayfa.screenshot({ path: path.join(process.cwd(), "debug-" + hataAyiklamaAdi + "-hata.png") });
        console.log("Hata ekran goruntusu kaydedildi: debug-" + hataAyiklamaAdi + "-hata.png");
      } catch (ssErr) { console.error("Hata ekran goruntusu alinamadi: " + ssErr.message); }
    }
    console.error("[uyari] Bulten sorgusu basarisiz (" + hedefTarihGuvenli(gunFarki) + "): " + hata.message);
    return null;
  } finally {
    await sayfa.close();
  }
}
function hedefTarihGuvenli(gunFarki) {
  try { return tarihGGAAYYYY(gunFarki); } catch { return "?"; }
}

async function main() {
  const { ILCE_MAP } = require("./ilce-map.js");

  // EPDK'nin ham verisinde Turkce "I" harfleri bazen bozuk geliyor (ozellikle
  // "Istanbul" - noktali "İ" yerine ASCII "I" kullanilmasi gibi). Bunu asmak
  // icin, il adlarini I/İ/ı/i farkini yok sayarak GEVSEK esletiriyoruz, ama
  // sonuc olarak HER ZAMAN ILCE_MAP'teki dogru/kanonik ismi kullaniyoruz.
  function gevsekAnahtar(ad) {
    return ad
      .toLocaleUpperCase("tr-TR")
      .replace(/[İI]/g, "I")
      .replace(/Ç/g, "C")
      .replace(/Ğ/g, "G")
      .replace(/Ö/g, "O")
      .replace(/Ş/g, "S")
      .replace(/Ü/g, "U")
      .trim();
  }
  const ilGevsekHarita = new Map();
  for (const kanonikIl of Object.keys(ILCE_MAP)) {
    ilGevsekHarita.set(gevsekAnahtar(kanonikIl), kanonikIl);
  }
  function kanonikIlAdiniBul(hamAd) {
    const normalize = ilAdiniNormalize(String(hamAd || "").trim());
    if (ILCE_MAP[normalize]) return normalize; // dogrudan eslesme - hizli yol
    return ilGevsekHarita.get(gevsekAnahtar(hamAd || "")) || null;
  }

  const bitisTarih = bugunTarihGGAAYYYY();
  const baslangicTarih = tarihGGAAYYYY(-(SORGU_ARALIGI_GUN - 1));
  console.log("Sorgulanacak aralik: " + baslangicTarih + " - " + bitisTarih);

  const indirmeKlasoruPetrol = fs.mkdtempSync(path.join(os.tmpdir(), "epdk-petrol-"));
  const indirmeKlasoruLpg = fs.mkdtempSync(path.join(os.tmpdir(), "epdk-lpg-"));

  const browser = await puppeteer.launch({
    headless: "new",
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  // ---- Gecici hatalara (timeout, agirlasan sayfa, vb.) karsi 1 kez yeniden
  // deneme sarmalayici. Ilk deneme patlarsa 5sn bekleyip bir kez daha dener;
  // o da patlarsa gercek hatayi oldugu gibi disari firlatir (sonsuz donguye
  // girmez, cagiran taraf zaten kendi try/catch'iyle bunu yakaliyor). ----
  async function birKezYenidenDeneyerekCalistir(islev, aciklama) {
    try {
      return await islev();
    } catch (ilkHata) {
      console.error("[uyari] " + aciklama + " ilk denemede basarisiz: " + ilkHata.message + " - 5sn sonra tekrar denenecek.");
      await bekle(5000);
      try {
        return await islev();
      } catch (ikinciHata) {
        console.error("[uyari] " + aciklama + " ikinci denemede de basarisiz: " + ikinciHata.message);
        throw ikinciHata;
      }
    }
  }

  let petrolXlsYolu, lpgXlsYolu;
  try {
    petrolXlsYolu = await birKezYenidenDeneyerekCalistir(
      () => sayfayiSorgulaVeIndir(browser, EPDK_PETROL_URL, indirmeKlasoruPetrol, baslangicTarih, bitisTarih, "petrol"),
      "Petrol raporu"
    );
  } catch (err) {
    console.error("[uyari] Petrol raporu cekilemedi (2 deneme sonrasi): " + err.message);
  }
  try {
    lpgXlsYolu = await birKezYenidenDeneyerekCalistir(
      () => sayfayiSorgulaVeIndir(browser, EPDK_LPG_URL, indirmeKlasoruLpg, baslangicTarih, bitisTarih, "lpg"),
      "LPG raporu"
    );
  } catch (err) {
    console.error("[uyari] LPG raporu cekilemedi (2 deneme sonrasi): " + err.message);
  }

  // ---- Ulusal bulten (Istanbul Avrupa Yakasi referans fiyati) ----
  // Tek gunluk sorgu oldugu icin, "bugun" bossa SORGU_ARALIGI_GUN kadar
  // geriye giderek en guncel yayinlanmis raporu buluyoruz. Her gun denemesi
  // de kendi icinde 1 kez yeniden deneniyor.
  let bultenSonuc = null;
  for (let g = 0; g < SORGU_ARALIGI_GUN && !bultenSonuc; g++) {
    try {
      bultenSonuc = await birKezYenidenDeneyerekCalistir(
        () => bultenSorgula(browser, -g, "bulten"),
        "Bulten sorgusu (gun -" + g + ")"
      );
    } catch (err) {
      console.error("[uyari] Bulten sorgusu (gun -" + g + ") 2 deneme sonrasi da basarisiz: " + err.message);
    }
  }

  await browser.close();


  if (!petrolXlsYolu && !lpgXlsYolu) throw new Error("Ne petrol ne LPG raporu indirilebildi - EPDK sitesi erisilemez olabilir.");

  function xlsOku(dosyaYolu) {
    if (!dosyaYolu) return [];
    const workbook = XLSX.readFile(dosyaYolu);
    const ilkSayfa = workbook.Sheets[workbook.SheetNames[0]];
    const satirlar = XLSX.utils.sheet_to_json(ilkSayfa, { defval: null });
    console.log(dosyaYolu + ": " + satirlar.length + " satir okundu.");
    return satirlar;
  }

  // GG.AA.YYYY formatindaki bir tarihi siralanabilir bir sayiya cevirir (YYYYAAGG).
  function tarihSiraDegeri(ggaayyyy) {
    const parcalar = String(ggaayyyy || "").split(".");
    if (parcalar.length !== 3) return -1;
    const [gg, aa, yyyy] = parcalar;
    return parseInt(yyyy, 10) * 10000 + parseInt(aa, 10) * 100 + parseInt(gg, 10);
  }

  // Bir satir listesinde gecen EN GUNCEL tarihi bulur, sonra sadece o tarihe
  // ait satirlari dondurur. Boylece "bugun" bossa otomatik olarak "dun"e,
  // o da bossa "evvelsi gune" duser - EPDK'nin yayinlama gecikmesine karsi.
  function enGuncelGuneGoreSuz(satirlar, tarihSutunAdi) {
    let enBuyuk = -1;
    for (const satir of satirlar) {
      const deger = tarihSiraDegeri(satir[tarihSutunAdi]);
      if (deger > enBuyuk) enBuyuk = deger;
    }
    if (enBuyuk === -1) return { satirlar: [], kullanilanTarih: null };
    const suzulmus = satirlar.filter((s) => tarihSiraDegeri(s[tarihSutunAdi]) === enBuyuk);
    return { satirlar: suzulmus, kullanilanTarih: enBuyuk };
  }

  function sutunBul(sutunlar, icerenMetin) {
    return sutunlar.find((s) => s.toLocaleLowerCase("tr-TR").includes(icerenMetin));
  }

  // Il bazinda, yakit tipine gore fiyatlari (firma adiyla birlikte) topla.
  const ilVerisi = {}; // il -> { benzin: [{fiyat, firma}], motorin: [...], lpg: [...] }
  function ekle(il, anahtar, fiyat, firma) {
    if (!ilVerisi[il]) ilVerisi[il] = { benzin: [], motorin: [], lpg: [] };
    ilVerisi[il][anahtar].push({ fiyat, firma });
  }

  // ---- Petrol raporu (Benzin + Motorin) ----
  let petrolSatirlari = xlsOku(petrolXlsYolu);
  if (petrolSatirlari.length) {
    const sutunlar = Object.keys(petrolSatirlari[0]);
    const ilSutun = sutunBul(sutunlar, "il");
    const yakitSutun = sutunBul(sutunlar, "yak");
    const fiyatSutun = sutunBul(sutunlar, "fiyat");
    const markaSutun = sutunBul(sutunlar, "marka");
    const tarihSutun = sutunBul(sutunlar, "tarih");
    if (!ilSutun || !yakitSutun || !fiyatSutun) {
      console.error("[uyari] Petrol raporunda beklenen sutunlar bulunamadi: " + sutunlar.join(", "));
      petrolSatirlari = [];
    } else if (tarihSutun) {
      const { satirlar: suzulmus, kullanilanTarih } = enGuncelGuneGoreSuz(petrolSatirlari, tarihSutun);
      console.log("Petrol: aralikta en guncel tarih = " + kullanilanTarih + " (" + suzulmus.length + " satir kullanilacak).");
      petrolSatirlari = suzulmus;
    }
    for (const satir of petrolSatirlari) {
      const il = kanonikIlAdiniBul(satir[ilSutun]);
      const yakit = String(satir[yakitSutun] || "");
      const fiyat = parseFloat(satir[fiyatSutun]);
      const firma = markaSutun ? String(satir[markaSutun] || "") : "";
      if (!il || !Number.isFinite(fiyat)) continue;
      if (yakit.includes("Kurşunsuz Benzin 95")) ekle(il, "benzin", fiyat, firma);
      else if (yakit.trim() === "Motorin" || yakit.includes("Motorin (Biodizel")) ekle(il, "motorin", fiyat, firma);
    }
  }

  // ---- LPG raporu (sadece Otogaz - tupluu/dokme LPG farkli birim, karistirilmaz) ----
  let lpgSatirlari = xlsOku(lpgXlsYolu);
  if (lpgSatirlari.length) {
    const sutunlar = Object.keys(lpgSatirlari[0]);
    const ilSutun = sutunBul(sutunlar, "il");
    const yakitSutun = sutunBul(sutunlar, "yak");
    const fiyatSutun = sutunBul(sutunlar, "fiyat");
    const firmaSutun = sutunBul(sutunlar, "firma");
    const tarihSutun = sutunBul(sutunlar, "geçerlilik") || sutunBul(sutunlar, "tarih");
    if (!ilSutun || !yakitSutun || !fiyatSutun) {
      console.error("[uyari] LPG raporunda beklenen sutunlar bulunamadi: " + sutunlar.join(", "));
      lpgSatirlari = [];
    } else if (tarihSutun) {
      const { satirlar: suzulmus, kullanilanTarih } = enGuncelGuneGoreSuz(lpgSatirlari, tarihSutun);
      console.log("LPG: aralikta en guncel tarih = " + kullanilanTarih + " (" + suzulmus.length + " satir kullanilacak).");
      lpgSatirlari = suzulmus;
    }
    for (const satir of lpgSatirlari) {
      const il = kanonikIlAdiniBul(satir[ilSutun]);
      const yakit = String(satir[yakitSutun] || "").trim();
      const fiyat = parseFloat(satir[fiyatSutun]);
      const firma = firmaSutun ? String(satir[firmaSutun] || "") : "";
      if (!il || !Number.isFinite(fiyat)) continue;
      if (yakit === "Otogaz") ekle(il, "lpg", fiyat, firma);
    }
  }

  // Bir kayit listesinden medyan hesaplar. Icinde bilinen buyuk/ulusal
  // dagitici(lar) varsa SADECE onlari kullanir; yoksa elde ne varsa kullanir.
  function medyanHesapla(kayitlar, yakitTuru) {
    if (!kayitlar.length) return null;
    const buyukler = kayitlar.filter((k) => buyukDagiticiMi(k.firma, yakitTuru));
    const kullanilacaklar = buyukler.length ? buyukler : kayitlar;
    const sayilar = kullanilacaklar.map((k) => k.fiyat).sort((a, b) => a - b);
    const orta = Math.floor(sayilar.length / 2);
    const v = sayilar.length % 2 ? sayilar[orta] : (sayilar[orta - 1] + sayilar[orta]) / 2;
    return Math.round(v * 100) / 100;
  }

  console.log(Object.keys(ilVerisi).length + " ilden veri islendi.");

  // Onceki fiyatlar.json'i oku (dun/gecmis icin).
  function eskiVeriyiOku() {
    try {
      const ham = fs.readFileSync(CIKTI_YOLU, "utf-8");
      const veri = JSON.parse(ham);
      const harita = new Map();
      for (const d of veri.ilceler || []) harita.set(d.il + "|" + d.ilce, d);
      return harita;
    } catch {
      return new Map();
    }
  }
  const eskiVeri = eskiVeriyiOku();

  // Kalici "son fiyat degisimi" kaydi: history yalnizca ~14 calismayi tutuyor (birkac saat); haber
  // betigi eski bir zam/indirim haberinin gerceklesip gerceklesmedigini bununla zaman damgali kontrol eder.
  function eskiSonDegisimOku() {
    try {
      const veri = JSON.parse(fs.readFileSync(CIKTI_YOLU, "utf-8"));
      return veri.sonDegisim && typeof veri.sonDegisim === "object" ? veri.sonDegisim : {};
    } catch {
      return {};
    }
  }

  function eskiUlusalOku() {
    try {
      const ham = fs.readFileSync(CIKTI_YOLU, "utf-8");
      const veri = JSON.parse(ham);
      return veri.ulusal || null;
    } catch {
      return null;
    }
  }

  // ---------- Ilceye ozgu kucuk kozmetik ofset ----------
  // EPDK ilce bazinda veri yayinlamiyor; ayni il medyanini butun ilcelere
  // duz kopyalamak yerine, ilce adindan (+ urun adindan) turetilen
  // deterministik ve KUCUK bir sapma ekliyoruz. Bu GERCEK bir ilce farki
  // DEGILDIR, sadece gorsel cesitlilik icindir; UI'da "Tahmini" etiketiyle
  // acikca belirtilir (bkz. app.tsx DistrictCard + "kaynak" alani).
  // djb2 hash - ilce/urun adindan sozde-rastgele ama HER ZAMAN AYNI sayiyi
  // uretir (calisma zamanlari arasinda fiyat rastgele zipmasin diye).
  function djb2Hash(str) {
    let hash = 5381;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) + hash + str.charCodeAt(i)) >>> 0; // hash*33 + c
    }
    return hash;
  }
  // Maksimum sapma (+/- bu deger), TL. 0.01 = en fazla 1 kurus: ilce fiyatlari
  // il medyaninin en fazla 1 kurus alti/ustunde olur (kullanici istegi: sapma az
  // olsun, buyuk farklar yapay gorunmesin).
  const ILCE_OFSET_TL = 0.01;

  function ilceOfsetiUygula(medyan, ilceAdi, urunAdi) {
    if (typeof medyan !== "number") return medyan;
    const hash = djb2Hash(ilceAdi + "|" + urunAdi);
    const normalize = (hash % 2000) / 1000 - 1; // -1..1 arasina yay
    const ofset = Math.round(normalize * ILCE_OFSET_TL * 100) / 100;
    return Math.round((medyan + ofset) * 100) / 100;
  }

  function yakitAlaniOlustur(bugunFiyat, eskiKayit, yakitAdi) {
    const eskiYakit = eskiKayit ? eskiKayit[yakitAdi] : null;
    const kullanilacakBugun = typeof bugunFiyat === "number" ? bugunFiyat
      : (eskiYakit && typeof eskiYakit.today === "number" ? eskiYakit.today : null);
    const dun = eskiYakit && typeof eskiYakit.today === "number" ? eskiYakit.today : kullanilacakBugun;
    const eskiGecmis = eskiYakit && Array.isArray(eskiYakit.history) ? eskiYakit.history : [];
    let gecmis = eskiGecmis.length ? eskiGecmis.slice() : (typeof dun === "number" ? [dun] : []);
    if (typeof bugunFiyat === "number") gecmis.push(bugunFiyat);
    gecmis = gecmis.slice(-MAKS_GECMIS);
    return { today: kullanilacakBugun, yesterday: dun, history: gecmis };
  }

  const ilceler = [];
  let basariliIl = 0;
  for (const il of Object.keys(ILCE_MAP)) {
    const veri = ilVerisi[il];
    const benzinMedyan = veri ? medyanHesapla(veri.benzin, "benzin") : null;
    const motorinMedyan = veri ? medyanHesapla(veri.motorin, "motorin") : null;
    const lpgMedyan = veri ? medyanHesapla(veri.lpg, "lpg") : null;
    if (benzinMedyan !== null || motorinMedyan !== null) basariliIl++;
    else console.error("[uyari] " + il + " icin EPDK raporunda veri bulunamadi.");

    for (const ilceAdi of ILCE_MAP[il]) {
      const eskiKayit = eskiVeri.get(il + "|" + ilceAdi) || null;
      ilceler.push({
        il,
        ilce: ilceAdi,
        kaynak: "il_medyani_tahmini",
        benzin: yakitAlaniOlustur(ilceOfsetiUygula(benzinMedyan, ilceAdi, "benzin"), eskiKayit, "benzin"),
        motorin: yakitAlaniOlustur(ilceOfsetiUygula(motorinMedyan, ilceAdi, "motorin"), eskiKayit, "motorin"),
        lpg: yakitAlaniOlustur(ilceOfsetiUygula(lpgMedyan, ilceAdi, "lpg"), eskiKayit, "lpg"),
      });
    }
  }

  // Il medyani degisimi: Ankara/Istanbul ilcelerinin ilk gecerli satirindan, onceki dosyaya gore.
  const sonDegisim = eskiSonDegisimOku();
  const simdiIso = new Date().toISOString();
  for (const urun of ["benzin", "motorin", "lpg"]) {
    const yeni = ilceler.find((x) => (x.il === "Ankara" || x.il === "İstanbul") && x[urun] && typeof x[urun].today === "number" && typeof x[urun].yesterday === "number");
    if (!yeni) continue;
    const once = yeni[urun].yesterday, sonra = yeni[urun].today;
    const fark = Math.round((sonra - once) * 100) / 100;
    if (Math.abs(fark) >= 0.05) sonDegisim[urun] = { tarih: simdiIso, once, sonra, fark };
  }

  const cikti = {
    guncelleme: simdiIso,
    sonDegisim,
    not: "Benzin, motorin ve LPG (Otogaz) fiyatlari EPDK'nin resmi bayi fiyat raporlarindan (bildirim.epdk.gov.tr) alinir; o ildeki tum firmalarin bildirdigi fiyatlarin MEDYANI kullanilir. EPDK ilce bazinda veri yayinlamadigindan, ilce fiyatlari il medyanina ilce adindan turetilen kucuk (+/-" + ILCE_OFSET_TL.toFixed(2) + " TL) deterministik bir tahmini sapma eklenerek hesaplanir; gercek ilce-bazli bildirim degildir (bkz. \"kaynak\": \"il_medyani_tahmini\").",
    ulusal: bultenSonuc
      ? { ...bultenSonuc, kaynak: "epdk_resmi_bulten" }
      : (eskiUlusalOku() || null),
    ulusalNot: "EPDK'nin resmi Bayi Satis Fiyati Bulteni'nden alinir. EPDK'nin kendi tanimina gore bu, ilgili dagiticilarin Istanbul Ili Avrupa Yakasi'ndaki bayileri adina beyan ettikleri fiyatlarin ortalamasidir - 81 ilin duz ortalamasi DEGILDIR, ama sektorde ve basinda 'ulusal referans fiyat' olarak yaygin kullanilan resmi EPDK rakamidir.",
    ilceler,
  };

  fs.writeFileSync(CIKTI_YOLU, JSON.stringify(cikti, null, 2), "utf-8");
  console.log("Yazildi: " + CIKTI_YOLU + " - " + ilceler.length + " ilce, " + basariliIl + "/" + Object.keys(ILCE_MAP).length + " il icin EPDK verisi bulundu.");

  try { fs.rmSync(indirmeKlasoruPetrol, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(indirmeKlasoruLpg, { recursive: true, force: true }); } catch {}
}

main().catch((err) => {
  console.error("Beklenmeyen hata:", err);
  process.exit(1);
});
