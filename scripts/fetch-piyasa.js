#!/usr/bin/env node
/**
 * fetch-piyasa.js
 * ---------------------------------------------------------------------
 * Brent petrol varil fiyatini (USD) ve USD/TRY kurunu cekip piyasa.json
 * dosyasina yazar. fiyatlar.json / haberler.json isinden TAMAMEN BAGIMSIZ:
 * ayri dosya, ayri script, ayri workflow. Bu betik onlarin uzerine yazmaz,
 * onlari okumaz.
 *
 * Kaynak: Yahoo Finance'in herkese acik "chart" API'si (anahtar gerekmez).
 *   - Brent: BZ=F (ICE Brent Crude futures, USD/varil)
 *   - USD/TRY: TRY=X (1 USD kac TRY)
 *
 * Calistirma: node scripts/fetch-piyasa.js
 * Cikti: ./piyasa.json
 * ---------------------------------------------------------------------
 */

const fs = require("fs");

const UA = "YakitNabzi/1.0 (+https://www.hudhudapps.com; destek@hudhudapps.com)";

async function sembolCek(sembol) {
  // 1mo: 7 gun onceki kapanisi da bulabilmek icin yeterli gecmis (hafta sonu/tatil bosluklarina dayanikli)
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sembol)}?range=1mo&interval=1d`;
  const yanit = await fetch(url, {
    headers: { "User-Agent": UA, "Accept": "application/json" },
  });
  if (!yanit.ok) throw new Error(`${sembol}: HTTP ${yanit.status}`);
  const veri = await yanit.json();
  const sonuc = veri && veri.chart && veri.chart.result && veri.chart.result[0];
  if (!sonuc || !sonuc.meta || typeof sonuc.meta.regularMarketPrice !== "number") {
    throw new Error(`${sembol}: beklenen alan bulunamadi`);
  }
  // Yahoo'nun "previousClose" alani cogu sembolde gelmiyor; "chartPreviousClose"
  // her zaman dolu geliyor (grafik baz noktasi) - once onu, yoksa digerini kullan.
  const kapanis = [sonuc.meta.chartPreviousClose, sonuc.meta.previousClose].find((v) => typeof v === "number");

  // 7 gun onceki kapanis: timestamp dizisinde "simdiden 7 gun once"ye en yakin olani bul
  let yediGunOnce = null;
  try {
    const zamanlar = sonuc.timestamp || [];
    const kapanislar = (sonuc.indicators && sonuc.indicators.quote && sonuc.indicators.quote[0] && sonuc.indicators.quote[0].close) || [];
    const hedef = Date.now() / 1000 - 7 * 86400;
    let enYakinIdx = -1, enYakinFark = Infinity;
    for (let i = 0; i < zamanlar.length; i++) {
      if (typeof kapanislar[i] !== "number") continue;
      const fark = Math.abs(zamanlar[i] - hedef);
      if (fark < enYakinFark) { enYakinFark = fark; enYakinIdx = i; }
    }
    if (enYakinIdx >= 0) yediGunOnce = kapanislar[enYakinIdx];
  } catch (e) { /* veri eksikse 7 gunluk karsilastirma atlanir */ }

  return {
    fiyat: sonuc.meta.regularMarketPrice,
    oncekiKapanis: typeof kapanis === "number" ? kapanis : null,
    yediGunOnce,
    paraBirimi: sonuc.meta.currency || null,
  };
}

function trFormat(sayi, ondalik = 2) {
  // 64.8 -> "64,80" (virgullu, Turkce gosterim)
  return sayi.toLocaleString("tr-TR", { minimumFractionDigits: ondalik, maximumFractionDigits: ondalik });
}

async function main() {
  const hatalar = [];
  let brent = null;
  let usdTry = null;

  try {
    brent = await sembolCek("BZ=F");
  } catch (e) {
    hatalar.push(String(e.message || e));
  }

  try {
    usdTry = await sembolCek("TRY=X");
  } catch (e) {
    hatalar.push(String(e.message || e));
  }

  if (!brent && !usdTry) {
    console.error("Ne Brent ne USD/TRY cekilebildi:", hatalar.join(" | "));
    process.exit(1); // mevcut piyasa.json'a dokunma, workflow "basarisiz" olarak isaretlensin
  }

  const mevcut = fs.existsSync("piyasa.json")
    ? JSON.parse(fs.readFileSync("piyasa.json", "utf-8"))
    : {};

  const yeni = {
    guncelleme: new Date().toISOString(),
    brent: brent ? trFormat(brent.fiyat) : mevcut.brent || null,
    brentOncekiKapanis: brent && brent.oncekiKapanis != null ? trFormat(brent.oncekiKapanis) : mevcut.brentOncekiKapanis || null,
    usdTry: usdTry ? trFormat(usdTry.fiyat) : mevcut.usdTry || null,
    usdTryOncekiKapanis: usdTry && usdTry.oncekiKapanis != null ? trFormat(usdTry.oncekiKapanis) : mevcut.usdTryOncekiKapanis || null,
    // Trend okunu (artis/azalis) hesaplamak icin ham sayilar - virgullu metni
    // uygulama tarafinda tekrar sayiya cevirmeye gerek kalmasin.
    brentSayi: brent ? brent.fiyat : mevcut.brentSayi ?? null,
    brentOncekiSayi: brent && brent.oncekiKapanis != null ? brent.oncekiKapanis : mevcut.brentOncekiSayi ?? null,
    usdTrySayi: usdTry ? usdTry.fiyat : mevcut.usdTrySayi ?? null,
    usdTryOncekiSayi: usdTry && usdTry.oncekiKapanis != null ? usdTry.oncekiKapanis : mevcut.usdTryOncekiSayi ?? null,
    // 7 gun onceki deger - haftalik trend satiri icin
    brent7GunSayi: brent && brent.yediGunOnce != null ? brent.yediGunOnce : mevcut.brent7GunSayi ?? null,
    usdTry7GunSayi: usdTry && usdTry.yediGunOnce != null ? usdTry.yediGunOnce : mevcut.usdTry7GunSayi ?? null,
    kaynak: "Yahoo Finance (BZ=F, TRY=X)",
  };

  if (hatalar.length) {
    console.warn("Kismi hata (diger deger korunuyor):", hatalar.join(" | "));
  }

  fs.writeFileSync("piyasa.json", JSON.stringify(yeni, null, 2) + "\n");
  console.log("piyasa.json yazildi:", yeni);
}

main().catch((e) => {
  console.error("Beklenmeyen hata:", e);
  process.exit(1);
});
