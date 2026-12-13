/**
 * ============================================================================
 *  APP RENDICIONES VENUE  ·  Backend (Google Apps Script)
 * ============================================================================
 *  Dos flujos:
 *   - TARJETA:   carpeta por INICIALES del titular; solapas por VENCIMIENTO (VTOs)
 *   - CAJA CHICA: carpeta por CCO; una sola solapa que acumula gastos
 *
 *  Todo dentro de:  <Unidad compartida> / Rendiciones / Tarjeta|Caja Chica / ...
 *  Info fija (desplegables + vencimientos) leída de la planilla INFO_SHEET_ID.
 *
 *  La app corre "a nombre del dueño" (executeAs USER_DEPLOYING), acceso DOMAIN.
 * ============================================================================
 */

const CONFIG = {
  // Planilla de info fija (CCOs, CUENTAS, AMEX, VTOs)
  INFO_SHEET_ID: '1e5E3DNWjHWiAHswNIIXAmj1nXODJVyQaJuh8KiFxcCY',
  TAB_CCOS:    'CCOs',
  TAB_CUENTAS: 'CUENTAS',
  TAB_AMEX:    'AMEX',
  TAB_VTOS:    'VTOs',
  CCO_ANIO_MINIMO: 2025, // en CCOs se muestran los de este año en adelante

  // Carpeta "Rendiciones" DENTRO de la Unidad compartida (pegá su ID).
  ROOT_FOLDER_ID: '1_kkBOM3lXaF7A7TLBFfHbXZOXsyYOdAr',
  SUB_TARJETA: 'Tarjeta',
  // TARJETA: desde este año, cada año tiene SU carpeta y SU planilla (Tarjeta/<INI>/2027/Rendicion <INI> 2027).
  // Los años anteriores quedan como estaban (Tarjeta/<INI>/Rendicion <INI>).
  TARJETA_ANUAL_DESDE: 2027,
  SUB_CAJA:    'Caja Chica',
  SOLAPA_CAJA: 'Gastos',
  CARPETA_IMAGENES: 'Imágenes',

  MONEDA_ESPERADA: 'ARS',
  GEMINI_MODEL: 'gemini-2.5-flash',
  GEMINI_MODEL_FALLBACK: 'gemini-2.0-flash'
};

// TARJETA: incluye TITULAR. CAJA CHICA: sin TITULAR. Ninguna lleva "CARGADO POR".
const ENC_TARJETA = [
  'ORDEN', 'FECHA', 'TIPO COMPROBANTE', 'PROVEEDOR', 'IMPORTE', 'MONEDA', 'TITULAR',
  'EVENTO (CCO)', 'CUENTA', 'QUIEN HIZO EL GASTO', 'COMENTARIO',
  'IMAGEN', 'CARGADO', 'ESTADO'
];
const ENC_CAJA = [
  'ORDEN', 'FECHA', 'TIPO COMPROBANTE', 'PROVEEDOR', 'IMPORTE', 'MONEDA',
  'EVENTO (CCO)', 'CUENTA', 'DESCRIPCION', 'QUIEN HIZO EL GASTO', 'COMENTARIO',
  'IMAGEN', 'CARGADO', 'ESTADO'
];
const COL_IMPORTE = 5;      // columna E (IMPORTE) en ambos formatos
const COL_MONEDA = 6;       // columna F (MONEDA) en ambos formatos
// Orden en que se muestran las monedas (totales y desplegable). Lo que no esté acá va después.
const PRIORIDAD_MONEDA = ['ARS', 'USD', 'PYG', 'MXN', 'EUR', 'CLP', 'BRL'];
const TOTAL_ROW = 6;        // tira de TOTALES por moneda (horizontal, fija arriba)
const HEADER_ROW = 7;       // fila de encabezados
const FIRST_DATA_ROW = 8;   // primera fila de datos
const CLR_NAVY = '#00263E';
const CLR_ORANGE = '#F15A24';
const CLR_GRIS = '#F1F3F5';   // fondo gris clarito de las filas de datos
const CLR_TEXTO = '#212721';  // texto oscuro de los datos
const CLR_ROJO_SUAVE = '#F8D7DA'; // fondo rojo suave para el estado "a revisar"
// Ancho (px) por nombre de columna
const ANCHO_COL = {
  'ORDEN': 58, 'FECHA': 95, 'TIPO COMPROBANTE': 120, 'PROVEEDOR': 150, 'IMPORTE': 115,
  'MONEDA': 70, 'TITULAR': 140, 'EVENTO (CCO)': 175, 'CUENTA': 150, 'DESCRIPCION': 170,
  'QUIEN HIZO EL GASTO': 140, 'COMENTARIO': 160, 'IMAGEN': 120, 'CARGADO': 120, 'ESTADO': 120
};

function getGeminiApiKey_() {
  const key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('Falta la clave de Gemini (Propiedades del script → GEMINI_API_KEY).');
  return key;
}


// ─────────────────────────────────────────────────────────────────────────
//  1) Mostrar la app
// ─────────────────────────────────────────────────────────────────────────
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Rendiciones Venue')
    .setFaviconUrl('https://raw.githubusercontent.com/Rooco83/Segunda-Pagina/claude/mobile-google-sheets-automation-64txcn/ticket-app/icon_tickets_512.png')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .addMetaTag('mobile-web-app-capable', 'yes');
}


// ─────────────────────────────────────────────────────────────────────────
//  2) Datos para los desplegables (se llama al abrir la app)
// ─────────────────────────────────────────────────────────────────────────
function getOpciones() {
  // Memoria corta (10 min): evita releer la planilla de info cada vez que alguien abre la app.
  const enMemoria = cacheLeer_(CACHE_OPCIONES);
  if (enMemoria && enMemoria.ccos && enMemoria.cuentas && enMemoria.titulares) return enMemoria;
  const res = { ccos: [], cuentas: [], titulares: [], aviso: '' };
  try { res.ccos = leerCCOs_(); } catch (e) { res.aviso += 'CCOs. '; }
  try { res.cuentas = leerCuentas_(); } catch (e) { res.aviso += 'Cuentas. '; }
  try { res.titulares = leerTitulares_(); } catch (e) { res.aviso += 'Titulares. '; }
  if (res.aviso) res.aviso = 'No se pudieron leer: ' + res.aviso + 'Revisá el ID/solapas de la planilla.';
  else cacheGuardar_(CACHE_OPCIONES, res); // solo se guarda si se leyó todo bien
  return res;
}

// Memoria corta del script (CacheService). Si falla por cualquier motivo, la app sigue leyendo la planilla.
const CACHE_OPCIONES = 'opciones_v1';
const CACHE_VTOS = 'vtos_v2';
const CACHE_SEGUNDOS = 600; // 10 minutos
function cacheLeer_(clave) {
  try {
    const txt = CacheService.getScriptCache().get(clave);
    return txt ? JSON.parse(txt) : null;
  } catch (e) { return null; }
}
function cacheGuardar_(clave, valor) {
  try { CacheService.getScriptCache().put(clave, JSON.stringify(valor), CACHE_SEGUNDOS); } catch (e) {}
}

function abrirInfo_() { return SpreadsheetApp.openById(CONFIG.INFO_SHEET_ID); }

function columnaA_(tabName) {
  const hoja = abrirInfo_().getSheetByName(tabName);
  if (!hoja || hoja.getLastRow() === 0) return [];
  return hoja.getRange(1, 1, hoja.getLastRow(), 1).getValues().map(function (f) { return String(f[0]).trim(); });
}

function leerCCOs_() {
  const vistos = {}, lista = [];
  columnaA_(CONFIG.TAB_CCOS).forEach(function (v) {
    const m = v.match(/^(\d{4})\s+\S/);
    if (m && parseInt(m[1], 10) >= CONFIG.CCO_ANIO_MINIMO && !vistos[v]) { vistos[v] = true; lista.push(v); }
  });
  return lista;
}

function leerCuentas_() {
  return columnaA_(CONFIG.TAB_CUENTAS).filter(function (v) {
    return v !== '' && v.toLowerCase() !== 'cuentas' && v.toLowerCase() !== 'cuenta';
  });
}

// AMEX: A = iniciales, B = nombre completo. Devuelve [{nombre, iniciales}].
function leerTitulares_() {
  const hoja = abrirInfo_().getSheetByName(CONFIG.TAB_AMEX);
  if (!hoja || hoja.getLastRow() === 0) return [];
  const vals = hoja.getRange(1, 1, hoja.getLastRow(), 2).getValues();
  const lista = [];
  vals.forEach(function (f) {
    const ini = String(f[0]).trim(), nom = String(f[1]).trim();
    if (ini && nom && nom.toLowerCase() !== 'nombre') lista.push({ nombre: nom, iniciales: ini });
  });
  return lista;
}

// VTOs: A = etiqueta ("agosto 2026"), B = "dd/mm/aaaa - dd/mm/aaaa"
function leerVtos_() {
  const mem = cacheLeer_(CACHE_VTOS);
  if (mem && mem.length) {
    return mem.map(function (v) { return { etiqueta: v.etiqueta, desde: new Date(v.desde), hasta: new Date(v.hasta) }; });
  }
  const lista = leerVtosDePlanilla_();
  if (lista.length) {
    cacheGuardar_(CACHE_VTOS, lista.map(function (v) { return { etiqueta: v.etiqueta, desde: v.desde.getTime(), hasta: v.hasta.getTime() }; }));
  }
  return lista;
}
// Lee TODAS las solapas cuyo nombre empiece con "VTOs" (ej: "VTOs", "VTOs 2027", "VTOs 2028"):
// así cada año puede tener su propia solapa y tocar/borrar una no afecta a las otras.
function leerVtosDePlanilla_() {
  const prefijo = CONFIG.TAB_VTOS.toLowerCase();
  let vals = [];
  abrirInfo_().getSheets().forEach(function (hoja) {
    if (hoja.getName().trim().toLowerCase().indexOf(prefijo) !== 0 || hoja.getLastRow() === 0) return;
    vals = vals.concat(hoja.getRange(1, 1, hoja.getLastRow(), 2).getValues());
  });
  const lista = [];
  vals.forEach(function (f) {
    const etiqueta = etiquetaVto_(f[0]);
    const rango = String(f[1]).trim();
    const fechas = rango.match(/(\d{1,2}\/\d{1,2}\/\d{4}).*?(\d{1,2}\/\d{1,2}\/\d{4})/);
    if (etiqueta && fechas) {
      const desde = parseFecha_(fechas[1]), hasta = parseFecha_(fechas[2]);
      if (desde && hasta) lista.push({ etiqueta: etiqueta, desde: desde, hasta: hasta });
    }
  });
  return lista;
}

// Devuelve { solapa, enVto, fechaOk, anio } para una fecha DD/MM/AAAA.
// Si cae dentro de un vencimiento → esa etiqueta. Si no → el mes/año del gasto (para revisar).
const MESES_ES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
function nombreMesAnio_(d) { return MESES_ES[d.getMonth()] + ' ' + d.getFullYear(); }
// Normaliza la etiqueta del VTO: si viene como fecha (celda de fecha o "dd/mm/aaaa") la pasa a "Mes Año".
function etiquetaVto_(v) {
  if (v instanceof Date) return nombreMesAnio_(v);
  const s = String(v).trim();
  const f = parseFecha_(s);
  return f ? nombreMesAnio_(f) : s;
}
function solapaParaFecha_(fechaStr) {
  const parsed = fechaGastoDate_(fechaStr); // día/mes leídos, pero SIEMPRE año corriente
  const fechaOk = !!parsed;              // ¿se pudo leer la fecha?
  const f = parsed || new Date();
  const vtos = leerVtos_();
  for (var i = 0; i < vtos.length; i++) {
    if (f >= vtos[i].desde && f <= diaFin_(vtos[i].hasta)) {
      return { solapa: vtos[i].etiqueta, enVto: true, fechaOk: fechaOk, anio: anioDeVto_(vtos[i]) };
    }
  }
  return { solapa: nombreMesAnio_(f), enVto: false, fechaOk: fechaOk, anio: f.getFullYear() };
}
// Año al que pertenece un vencimiento: el que figura en su etiqueta ("Enero 2027"); si no tiene, el de su fecha "hasta".
// Así los gastos de fines de diciembre que entran en el vencimiento de enero van a la planilla del año nuevo.
function anioDeVto_(v) {
  const m = String(v.etiqueta).match(/\b(20\d{2})\b/);
  return m ? parseInt(m[1], 10) : v.hasta.getFullYear();
}


// ─────────────────────────────────────────────────────────────────────────
//  3) Leer el comprobante con Gemini (se llama al subir la foto)
//     Devuelve datos EDITABLES para que la persona confirme o corrija.
// ─────────────────────────────────────────────────────────────────────────
function leerComprobante(base64, mimeType) {
  const prompt =
    'Sos un asistente que extrae datos de comprobantes (facturas, tickets, recibos), ' +
    'incluso capturas o fotos torcidas. Interpretá el significado, no la palabra exacta.\n' +
    'Devolvé SOLO lo que puedas leer con seguridad:\n' +
    '- tipo_comprobante: tipo del comprobante (ej: "Factura A", "Factura B", "Factura C", "Ticket", "Recibo", "Nota de crédito"). Si no se distingue, "Ticket".\n' +
    '- fecha: fecha del comprobante en formato DD/MM/AAAA.\n' +
    '- proveedor: nombre del comercio o empresa que EMITE la factura (quien vende/cobra). ' +
    'MUY IMPORTANTE: NUESTRA empresa es "POLENTA S.R.L." (también llamada "Venue" / "Venue Brand Experience"), ' +
    'CUIT 33709042829, domicilio Zapiola 1085, CABA. Esa NO es el proveedor: es el CLIENTE/DESTINATARIO de la factura. ' +
    'Nunca devuelvas Polenta/Venue como proveedor; el proveedor es SIEMPRE la otra parte (el que nos vende).\n' +
    '- importe_total: el monto TOTAL final a pagar, como número. IMPORTANTE: los comprobantes usan formato ARGENTINO, donde el punto (.) separa MILES y la coma (,) separa decimales. Ejemplos: "$128.400" = 128400 ; "$1.234,56" = 1234.56 ; "$500" = 500. Devolvé el número COMPLETO, sin separador de miles, usando punto solo si hay decimales.\n' +
    '- moneda: código (ARS, USD, EUR, etc.).\n' +
    'Si algún dato no aparece, devolvé cadena vacía (0 para el importe).';

  const payload = {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mimeType || 'image/jpeg', data: base64 } }] }],
    generationConfig: {
      temperature: 0, responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          tipo_comprobante: { type: 'STRING' },
          fecha:            { type: 'STRING' },
          proveedor:        { type: 'STRING' },
          importe_total:    { type: 'NUMBER' },
          moneda:           { type: 'STRING' }
        }
      }
    }
  };
  const opciones = { method: 'post', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true };
  const key = getGeminiApiKey_();
  const base = 'https://generativelanguage.googleapis.com/v1beta/models/';
  const modelos = [CONFIG.GEMINI_MODEL, CONFIG.GEMINI_MODEL_FALLBACK];
  let ultimo = 'Gemini no respondió';

  for (var mi = 0; mi < modelos.length; mi++) {
    const url = base + modelos[mi] + ':generateContent?key=' + key;
    for (var intento = 0; intento < 3; intento++) {
      const r = UrlFetchApp.fetch(url, opciones);
      const c = r.getResponseCode();
      if (c === 200) {
        const j = JSON.parse(r.getContentText());
        const d = JSON.parse(j.candidates[0].content.parts[0].text);
        return { ok: true, tipoComprobante: d.tipo_comprobante || '', fecha: d.fecha || '',
                 proveedor: d.proveedor || '', importe: d.importe_total || '', moneda: (d.moneda || '').toUpperCase() };
      }
      ultimo = 'Gemini (' + modelos[mi] + ') respondió ' + c;
      if (c === 503 || c === 429 || c === 500) { Utilities.sleep(1200 * (intento + 1)); continue; }
      break;
    }
  }
  return { ok: false, error: ultimo + '. Probá de nuevo o cargá los datos a mano.' };
}


// ─────────────────────────────────────────────────────────────────────────
//  4) Guardar el gasto
//     payload = { tipo, titular, iniciales, cco, cuenta, descripcion, quienGasto,
//                 comentario, tipoComprobante, fecha, proveedor, importe, moneda,
//                 imagenBase64, mimeType }
// ─────────────────────────────────────────────────────────────────────────
function procesarTicket(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const esTarjeta = (p.tipo === 'tarjeta');
    const root = DriveApp.getFolderById(CONFIG.ROOT_FOLDER_ID);
    let carpetaDestino, ssName, solapa, fueraDeVto = false, fechaIlegible = false;

    if (esTarjeta) {
      const ini = limpiarNombre_(p.iniciales || '');
      if (!ini) return { ok: false, error: 'Elegí un titular de tarjeta.' };
      const info = solapaParaFecha_(p.fecha);
      carpetaDestino = getOrCreateSubcarpeta_(getOrCreateSubcarpeta_(root, CONFIG.SUB_TARJETA), ini);
      ssName = 'Rendicion ' + ini;
      if (info.anio >= CONFIG.TARJETA_ANUAL_DESDE) { // planilla y carpeta propias del año (lo define la SOLAPA)
        carpetaDestino = getOrCreateSubcarpeta_(carpetaDestino, String(info.anio));
        ssName = 'Rendicion ' + ini + ' ' + info.anio;
      }
      solapa = info.solapa;
      fueraDeVto = !info.enVto;
      fechaIlegible = !info.fechaOk;
    } else {
      const cco = String(p.cco || '').trim();
      if (!cco) return { ok: false, error: 'Elegí el evento (CCO).' };
      carpetaDestino = getOrCreateSubcarpeta_(getOrCreateSubcarpeta_(root, CONFIG.SUB_CAJA), limpiarNombre_(cco));
      ssName = 'Rendicion ' + limpiarNombre_(cco);
      solapa = CONFIG.SOLAPA_CAJA;
    }

    const headers = esTarjeta ? ENC_TARJETA : ENC_CAJA;
    const ss = getSpreadsheetIn_(carpetaDestino, ssName);
    const hoja = getOrCreateHoja_(ss, solapa, esTarjeta ? (p.titular || '') : (p.cco || ''), esTarjeta ? solapa : '', headers);
    prepararCCO_(ss, hoja); // desplegable de EVENTO (CCO) conectado a la planilla matriz (nunca frena la carga)

    // Devolución (Nota de crédito) — SOLO Tarjeta: el importe se guarda en NEGATIVO para que reste del total.
    const esDevol = esTarjeta && (p.devolucion === true || esNotaCredito_(p.tipoComprobante));
    let importeNum = parseImporte_(p.importe);
    if (esDevol && importeNum > 0) importeNum = -importeNum;

    // Chequeo de DUPLICADO (misma fecha, proveedor, importe y moneda). Si no lo fuerzan, avisar sin guardar.
    const dupOrden = buscarDuplicado_(hoja, p, importeNum);
    if (dupOrden && !p.forzar) {
      return { ok: false, duplicado: true, ordenExistente: dupOrden, moneda: normalizarMoneda_(p.moneda) };
    }

    // Imágenes: en Tarjeta, además se separan por solapa (ej: Imágenes/Mayo 2026/).
    let carpetaImg = getOrCreateSubcarpeta_(carpetaDestino, CONFIG.CARPETA_IMAGENES);
    if (esTarjeta) carpetaImg = getOrCreateSubcarpeta_(carpetaImg, limpiarNombre_(solapa));

    const orden = siguienteNumeroDeOrden_(hoja);
    const ordenTxt = String(orden).padStart(4, '0');

    let estado = 'OK';
    if (dupOrden) estado = agregarAviso_(estado, 'posible duplicado del #' + dupOrden);
    if (fueraDeVto) estado = agregarAviso_(estado, 'fecha fuera de los vencimientos');
    if (!p.importe) estado = agregarAviso_(estado, 'sin importe');
    if (fechaIlegible) estado = agregarAviso_(estado, 'no se pudo leer la fecha — revisá la solapa');
    if (esDevol) estado = (estado === 'OK') ? 'Devolución (Nota de crédito)' : ('Devolución; ' + estado);

    // Guardar imagen o, si es carga manual, un texto con los datos.
    let link = '';
    const nombreBase = ordenTxt + (p.proveedor ? ' - ' + limpiarNombre_(p.proveedor) : ' - gasto');
    try {
      if (p.imagenBase64) {
        link = guardarImagen_(carpetaImg, p.imagenBase64, p.mimeType, nombreBase);
      } else {
        link = guardarTextoManual_(carpetaImg, nombreBase, p);
        estado = agregarAviso_(estado, 'sin comprobante (carga manual)');
      }
    } catch (e) {
      estado = agregarAviso_(estado, 'no se guardó el archivo: ' + e.message);
    }

    const monedaTxt = normalizarMoneda_(p.moneda);
    const T = textoSeguro_; // los textos se guardan como TEXTO (un "+54…" o "=…" no se toma como número/fórmula)
    const comun = [orden, fechaGastoStr_(p.fecha), T(p.tipoComprobante), T(p.proveedor), importeNum, monedaTxt];
    const valores = esTarjeta
      ? comun.concat([T(p.titular), T(p.cco), T(p.cuenta), T(p.quienGasto), T(p.comentario), link, new Date(), estado])
      : comun.concat([T(p.cco), T(p.cuenta), T(p.descripcion), T(p.quienGasto), T(p.comentario), link, new Date(), estado]);
    const filaNueva = agregarFila_(hoja, valores, monedaTxt);
    if (fueraDeVto || dupOrden || fechaIlegible) hoja.getRange(filaNueva, valores.length).setBackground(CLR_ROJO_SUAVE);

    return {
      ok: true, orden: ordenTxt, tipo: p.tipo, titular: p.titular || '', cco: p.cco || '',
      solapa: solapa, proveedor: p.proveedor || '', importe: p.importe || '', moneda: monedaTxt,
      estado: estado, carpetaUrl: carpetaDestino.getUrl(), hojaUrl: ss.getUrl()
    };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    lock.releaseLock();
  }
}


// ─────────────────────────────────────────────────────────────────────────
//  Helpers de Drive / Sheets
// ─────────────────────────────────────────────────────────────────────────
function getOrCreateSubcarpeta_(padre, nombre) {
  const it = padre.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : padre.createFolder(nombre);
}

function getSpreadsheetIn_(folder, nombre) {
  const it = folder.getFilesByName(nombre);
  if (it.hasNext()) return SpreadsheetApp.open(it.next());
  const ss = SpreadsheetApp.create(nombre);
  DriveApp.getFileById(ss.getId()).moveTo(folder);
  // Nota: la edición para el equipo se resuelve compartiendo la CARPETA como "Editor" (una vez),
  // así los archivos de adentro se heredan editables sin mandar mails de "compartí un archivo".
  return ss;
}

function getOrCreateHoja_(ss, solapa, nombreCtx, fechaCtx, headers) {
  let hoja = ss.getSheetByName(solapa);
  if (hoja) return hoja; // ya existe y está formateada
  const primera = ss.getSheets()[0];
  if (primera && primera.getLastRow() === 0 && ['Hoja 1', 'Hoja1', 'Sheet1'].indexOf(primera.getName()) > -1) {
    primera.setName(solapa); hoja = primera;
  } else {
    hoja = ss.insertSheet(solapa);
  }
  construirFormato_(hoja, nombreCtx, fechaCtx, headers);
  return hoja;
}

// Arma el formato estilo "Planilla de Rendición" (bloque de marca, título, encabezados, TOTAL).
function construirFormato_(hoja, nombreCtx, fechaCtx, headers) {
  const n = headers.length;
  const esCaja = (headers.indexOf('DESCRIPCION') > -1); // Caja Chica tiene DESCRIPCION
  hoja.getRange('A1:C1').merge().setValue('VENUE BRAND EXPERIENCE').setFontWeight('bold');
  hoja.getRange('A2:C2').merge().setValue('Nombre: ' + (nombreCtx || ''));
  hoja.getRange('A3:C3').merge().setValue('Fecha: ' + (fechaCtx || ''));
  hoja.getRange('A1:C3').setBackground(CLR_NAVY).setFontColor('#FFFFFF');

  hoja.getRange(5, 1, 1, n).merge().setValue('PLANILLA DE RENDICION')
    .setBackground(CLR_ORANGE).setFontColor('#FFFFFF').setFontWeight('bold').setHorizontalAlignment('center');

  // Layout: en Caja Chica bajamos 2 filas para meter "Efectivo entregado" + su cartelito DEBAJO del título.
  const totalRow = esCaja ? TOTAL_ROW + 2 : TOTAL_ROW;            // caja 8 / tarjeta 6
  const headerRow = esCaja ? HEADER_ROW + 2 : HEADER_ROW;         // caja 9 / tarjeta 7
  const firstData = esCaja ? FIRST_DATA_ROW + 2 : FIRST_DATA_ROW; // caja 10 / tarjeta 8

  const impColT = columnaLetra_(COL_IMPORTE), monColT = columnaLetra_(COL_MONEDA);
  const rMonT = '$' + monColT + '$' + firstData + ':$' + monColT;
  const rImpT = '$' + impColT + '$' + firstData + ':$' + impColT;
  const locT = (function () { try { return hoja.getParent().getSpreadsheetLocale(); } catch (e) { return ''; } })();
  const s = (locT && locT.indexOf('en') === 0) ? ',' : ';';

  // CAJA CHICA: debajo del título → "Efectivo entregado" (fila 6, celdas AMARILLAS) + cartelito (fila 7).
  if (esCaja) {
    const AMAR = '#FFF3B0', AMAR_SUAVE = '#FFFDF0';
    hoja.getRange('A6:B6').merge().setValue('💵 EFECTIVO ENTREGADO')
      .setBackground(CLR_NAVY).setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(10)
      .setHorizontalAlignment('center').setVerticalAlignment('middle');
    hoja.getRange('C6').setBackground(AMAR).setFontColor(CLR_TEXTO).setFontWeight('bold')
      .setNumberFormat('#,##0.00').setHorizontalAlignment('right').setVerticalAlignment('middle')
      .setBorder(true, true, true, true, false, false, '#E6C200', SpreadsheetApp.BorderStyle.SOLID)
      .setNote('Escribí acá el efectivo que te entregaron para esta caja.')
      .setDataValidation(SpreadsheetApp.newDataValidation()
        .requireNumberGreaterThanOrEqualTo(0).setAllowInvalid(false)
        .setHelpText('Escribí el efectivo entregado (solo número).').build());
    hoja.getRange('D6').setBackground(AMAR).setFontWeight('bold').setHorizontalAlignment('center').setVerticalAlignment('middle')
      .setBorder(true, true, true, true, false, false, '#E6C200', SpreadsheetApp.BorderStyle.SOLID)
      .setDataValidation(SpreadsheetApp.newDataValidation()
        .requireValueInList(PRIORIDAD_MONEDA, true).setAllowInvalid(true)
        .setHelpText('Elegí la moneda entregada.').build());
    hoja.getRange('E6:G6').merge().setValue('SALDO A DEVOLVER')
      .setBackground(CLR_NAVY).setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(10)
      .setHorizontalAlignment('center').setVerticalAlignment('middle');
    const fSaldo = '=IF(OR($C$6=""' + s + '$D$6="")' + s + '""' + s + '$C$6-SUMIF(' + rMonT + s + '$D$6' + s + rImpT + '))';
    hoja.getRange('H6').setFormula(fSaldo).setNumberFormat('#,##0.00')
      .setBackground(CLR_ORANGE).setFontColor('#FFFFFF').setFontWeight('bold')
      .setHorizontalAlignment('right').setVerticalAlignment('middle');
    // Fila 7: cartelitos guía, sutiles (italic) debajo de cada casillero amarillo.
    hoja.getRange('A7:B7').merge().setValue('👆 Escribí lo que te dieron')
      .setBackground(AMAR_SUAVE).setFontColor('#8a6d00').setFontStyle('italic').setFontSize(9).setHorizontalAlignment('center');
    hoja.getRange('C7:D7').merge().setValue('monto + moneda')
      .setBackground(AMAR_SUAVE).setFontColor('#8a6d00').setFontStyle('italic').setFontSize(9).setHorizontalAlignment('center');
    hoja.getRange('H7').setNumberFormat('@').setValue(' = entregado − gastado') // espacio inicial: evita que se tome como fórmula
      .setFontColor('#8a6d00').setFontStyle('italic').setFontSize(9).setHorizontalAlignment('right');
    hoja.setRowHeight(6, 30); hoja.setRowHeight(7, 20);
  }

  // Tira de TOTALES por moneda: UNA sola celda, fórmula viva (solo muestra monedas con gastos).
  const sumif = 'SUMIF(' + rMonT + s + 'c' + s + rImpT + ')';
  const lambda = 'LAMBDA(c' + s + 'c&" "&TEXT(' + sumif + s + '"#,##0.00"))';
  const uniq = 'UNIQUE(FILTER(' + rMonT + s + rMonT + '<>""))';
  const mapa = 'MAP(' + uniq + s + lambda + ')';
  const formulaTot = '="💰  TOTAL GASTADO:      "&IFERROR(TEXTJOIN("        "' + s + 'TRUE' + s + mapa + ')' + s + '"")';
  hoja.getRange(totalRow, 1, 1, n).merge()
    .setBackground(CLR_NAVY).setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(13)
    .setHorizontalAlignment('left').setVerticalAlignment('middle');
  hoja.getRange(totalRow, 1).setFormula(formulaTot);
  hoja.setRowHeight(totalRow, 40);

  hoja.getRange(headerRow, 1, 1, n).setValues([headers])
    .setBackground(CLR_NAVY).setFontColor('#FFFFFF').setFontWeight('bold').setHorizontalAlignment('center');

  hoja.setFrozenRows(headerRow);
  // Anchos fijos + texto que se ajusta dentro de la celda (wrap)
  for (var i = 0; i < n; i++) hoja.setColumnWidth(i + 1, ANCHO_COL[headers[i]] || 120);
  hoja.getRange(headerRow, 1, hoja.getMaxRows() - headerRow + 1, n).setWrap(true);

  // Pre-formato de la zona de datos (gris, bordes, centrado) para que la carga MANUAL se vea IGUAL
  // que la del app desde la primera carga.
  const filasZona = Math.min(200, hoja.getMaxRows() - firstData + 1);
  hoja.getRange(firstData, 1, filasZona, n)
    .setBackground(CLR_GRIS).setFontColor(CLR_TEXTO)
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true)
    .setBorder(true, true, true, true, true, true, '#CBD2D9', SpreadsheetApp.BorderStyle.SOLID);

  // Validaciones para la carga MANUAL (así el que escribe a mano no se equivoca):
  // IMPORTE: solo números (la moneda se indica en la columna de al lado).
  const reglaNum = SpreadsheetApp.newDataValidation()
    .requireNumberBetween(-999999999999, 999999999999).setAllowInvalid(false)
    .setHelpText('Ingresá solo el número del importe (negativo si es devolución).').build();
  hoja.getRange(firstData, COL_IMPORTE, filasZona, 1).setDataValidation(reglaNum).setNumberFormat('#,##0.00');
  // MONEDA: desplegable con las monedas de la app.
  const reglaMon = SpreadsheetApp.newDataValidation()
    .requireValueInList(PRIORIDAD_MONEDA, true).setAllowInvalid(true)
    .setHelpText('Elegí la moneda de la lista.').build();
  hoja.getRange(firstData, COL_MONEDA, filasZona, 1).setDataValidation(reglaMon);

  // Aviso automático: si hay IMPORTE pero falta la MONEDA, se pinta la celda de MONEDA en rojo
  // (ese gasto NO se suma al total hasta completar la moneda). Se enciende solo (formato condicional).
  const rangoMon = hoja.getRange(firstData, COL_MONEDA, filasZona, 1);
  const formulaFalta = '=($' + impColT + firstData + '<>"")*($' + monColT + firstData + '="")'; // sin comas/;: a prueba de idioma
  const reglaFalta = SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied(formulaFalta)
    .setBackground(CLR_ROJO_SUAVE).setFontColor('#B3261E')
    .setRanges([rangoMon]).build();
  const reglas = hoja.getConditionalFormatRules();
  reglas.push(reglaFalta);
  hoja.setConditionalFormatRules(reglas);
}

// Detecta el layout real de la planilla (dónde está la fila ORDEN) para que Tarjeta y Caja —que tienen
// distinta cantidad de filas arriba— funcionen igual. Devuelve { headerRow, firstDataRow }.
function layoutHoja_(hoja) {
  const nfilas = Math.min(15, hoja.getMaxRows());
  const vals = hoja.getRange(1, 1, nfilas, 1).getValues();
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][0]).trim().toUpperCase() === 'ORDEN') {
      return { headerRow: i + 1, firstDataRow: i + 2 };
    }
  }
  return { headerRow: HEADER_ROW, firstDataRow: FIRST_DATA_ROW };
}

// Inserta una fila de datos al final. La tira de TOTALES es una fórmula fija que se actualiza sola.
function agregarFila_(hoja, valores, monedaTxt) {
  const n = valores.length;
  const FD = layoutHoja_(hoja).firstDataRow;
  const last = hoja.getLastRow();
  const fila = (last < FD) ? FD : last + 1;
  hoja.getRange(fila, 1, 1, n).setValues([valores]);
  hoja.getRange(fila, 1, 1, n)
    .setBackground(CLR_GRIS).setFontColor(CLR_TEXTO)
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true)
    .setBorder(true, true, true, true, true, true, '#CBD2D9', SpreadsheetApp.BorderStyle.SOLID);
  hoja.getRange(fila, COL_IMPORTE).setNumberFormat('#,##0.00');
  return fila;
}

function columnaLetra_(num) {
  let s = '';
  while (num > 0) { const m = (num - 1) % 26; s = String.fromCharCode(65 + m) + s; num = Math.floor((num - 1) / 26); }
  return s;
}

function siguienteNumeroDeOrden_(hoja) {
  const FD = layoutHoja_(hoja).firstDataRow;
  const last = hoja.getLastRow();
  if (last < FD) return 1; // aún no hay datos
  const vals = hoja.getRange(FD, 1, last - FD + 1, 1).getValues();
  let max = 0;
  vals.forEach(function (f) {
    if (String(f[0]).indexOf('TOTAL') === 0) return; // saltear filas de TOTAL por moneda
    const nn = parseInt(f[0], 10);
    if (!isNaN(nn) && nn > max) max = nn;
  });
  return max + 1;
}

// Extensión de archivo según el tipo (mime). Soporta imágenes, PDF y cualquier otro.
function extDeMime_(mimeType) {
  const m = String(mimeType || '').toLowerCase();
  if (m.indexOf('pdf') > -1) return '.pdf';
  if (m.indexOf('png') > -1) return '.png';
  if (m.indexOf('webp') > -1) return '.webp';
  if (m.indexOf('heic') > -1) return '.heic';
  if (m.indexOf('heif') > -1) return '.heif';
  if (m.indexOf('gif') > -1) return '.gif';
  if (m.indexOf('jpeg') > -1 || m.indexOf('jpg') > -1) return '.jpg';
  const slash = m.indexOf('/');
  return slash > -1 ? '.' + m.slice(slash + 1).replace(/[^a-z0-9]/g, '') : '.bin';
}

function guardarImagen_(carpeta, base64, mimeType, nombre) {
  const blob = Utilities.newBlob(Utilities.base64Decode(base64), mimeType || 'application/octet-stream', nombre + extDeMime_(mimeType));
  return carpeta.createFile(blob).getUrl();
}

function guardarTextoManual_(carpeta, nombre, p) {
  const txt =
    'CARGA MANUAL (sin comprobante)\n' +
    'Tipo: ' + (p.tipoComprobante || '-') + '\n' +
    'Fecha: ' + (p.fecha || '-') + '\n' +
    'Proveedor: ' + (p.proveedor || '-') + '\n' +
    'Importe: ' + (p.importe || '-') + ' ' + (p.moneda || '') + '\n' +
    'Quién hizo el gasto: ' + (p.quienGasto || '-') + '\n' +
    'Comentario: ' + (p.comentario || '-') + '\n';
  return carpeta.createFile(nombre + ' (manual).txt', txt, 'text/plain').getUrl();
}


// ─────────────────────────────────────────────────────────────────────────
//  Helpers varios
// ─────────────────────────────────────────────────────────────────────────
function parseFecha_(s) {
  // Acepta DD/MM/AAAA, DD-MM-AAAA, DD.MM.AAAA (y año de 2 dígitos).
  const m = String(s).match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (!m) return null;
  let y = parseInt(m[3], 10);
  if (y < 100) y += 2000;
  return new Date(y, parseInt(m[2], 10) - 1, parseInt(m[1], 10));
}
function diaFin_(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59); }

// TODO gasto se computa al AÑO CORRIENTE: toma día y mes de la fecha, pero fuerza el año actual.
// Única excepción (cambio de año): si así quedara más de un mes en el FUTURO (ej: ticket del 28/12
// cargado en enero), corresponde al año anterior.
function fechaGastoDate_(s) {
  let d = parseFecha_(s);
  if (!d) {
    const m = String(s).match(/^\s*(\d{1,2})[\/\-.](\d{1,2})\s*$/); // por si viene solo DD/MM
    if (m) d = new Date(2000, parseInt(m[2], 10) - 1, parseInt(m[1], 10));
  }
  if (!d) return null;
  const hoy = new Date();
  const res = new Date(hoy.getFullYear(), d.getMonth(), d.getDate());
  const limite = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 31);
  return (res > limite) ? new Date(hoy.getFullYear() - 1, d.getMonth(), d.getDate()) : res;
}
function fechaGastoStr_(s) {
  const d = fechaGastoDate_(s);
  return d ? Utilities.formatDate(d, Session.getScriptTimeZone(), 'dd/MM/yyyy') : String(s == null ? '' : s).trim();
}

// ¿El tipo de comprobante es una Nota de crédito / devolución? (NC, NS, "nota de credito").
function esNotaCredito_(tipo) {
  const t = String(tipo || '').toLowerCase().replace(/\./g, '').trim();
  return /nota\s*de\s*cr[ée]dito/.test(t) || t === 'nc' || t === 'ns' || /\bn\/?c\b/.test(t);
}

// Normaliza una fecha (Date o texto, con / - o .) a "dd/MM/yyyy". Sirve para guardar y comparar.
function normalizarFecha_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'dd/MM/yyyy');
  const d = parseFecha_(v);
  if (d) return Utilities.formatDate(d, Session.getScriptTimeZone(), 'dd/MM/yyyy');
  return String(v == null ? '' : v).trim();
}

// Busca si ya hay una fila con misma FECHA, PROVEEDOR, IMPORTE y MONEDA. Devuelve el ORDEN existente o null.
// importeFirmado: el importe con signo (negativo si es devolución), para comparar bien.
function buscarDuplicado_(hoja, p, importeFirmado) {
  const FD = layoutHoja_(hoja).firstDataRow;
  const last = hoja.getLastRow();
  if (last < FD) return null;
  const fechaN = fechaGastoStr_(p.fecha); // comparar con año corriente forzado
  const provN = String(p.proveedor || '').trim().toLowerCase();
  const impN = (importeFirmado === undefined || importeFirmado === null) ? parseImporte_(p.importe) : importeFirmado;
  const monN = normalizarMoneda_(p.moneda);
  // Columnas: 1 ORDEN, 2 FECHA, 4 PROVEEDOR, 5 IMPORTE, 6 MONEDA
  const datos = hoja.getRange(FD, 1, last - FD + 1, COL_MONEDA).getValues();
  for (var i = 0; i < datos.length; i++) {
    var r = datos[i];
    if (String(r[3]).trim() === '' && String(r[COL_MONEDA - 1]).trim() === '') continue; // fila vacía
    if (normalizarFecha_(r[1]) === fechaN &&
        String(r[3]).trim().toLowerCase() === provN &&
        (Number(r[4]) || 0) === impN &&
        String(r[COL_MONEDA - 1]).trim().toUpperCase() === monN) {
      return String(r[0]); // ORDEN existente
    }
  }
  return null;
}

// Convierte "10.000,00" / "10000.00" / 10000 a número.
// Formato ARGENTINO: el punto (.) es separador de miles y la coma (,) el decimal.
// Ej: "128.400" -> 128400 ; "1.234,56" -> 1234.56 ; "128400" -> 128400.
// Excepción: punto decimal tipeado a mano con 1 o 2 decimales ("1500.50" -> 1500.5) y formato
// inglés ("1,234.56" -> 1234.56). Con 3 dígitos después del punto sigue siendo miles.
function parseImporte_(v) {
  if (typeof v === 'number') return v;
  let s = String(v == null ? '' : v).replace(/[^\d.,-]/g, '');
  if (s === '') return '';
  if (/^-?\d+\.\d{1,2}$/.test(s)) {
    // un solo punto con 1-2 decimales y sin coma: es decimal, se deja como está
  } else if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(s)) {
    s = s.replace(/,/g, ''); // formato inglés: la coma separa miles
  } else {
    s = s.replace(/\./g, '').replace(',', '.');
  }
  const n = parseFloat(s);
  return isNaN(n) ? '' : n;
}

// Normaliza la moneda a un código único (ARS, USD, EUR…) para que "dólares", "U$S",
// "usd", etc. no generen totales separados. Si no la reconoce, devuelve el texto en mayúsculas.
function normalizarMoneda_(txt) {
  let s = String(txt == null ? '' : txt).trim().toUpperCase().replace(/\./g, '').replace(/\s+/g, ' ');
  if (!s) return CONFIG.MONEDA_ESPERADA; // ARS por defecto
  const MAPA = {
    'ARS': 'ARS', 'PESO': 'ARS', 'PESOS': 'ARS', 'PESO ARGENTINO': 'ARS', 'PESOS ARGENTINOS': 'ARS', '$': 'ARS', 'AR$': 'ARS', 'ARS$': 'ARS',
    'USD': 'USD', 'US$': 'USD', 'U$S': 'USD', 'U$D': 'USD', 'DOLAR': 'USD', 'DOLARES': 'USD', 'DÓLAR': 'USD', 'DÓLARES': 'USD', 'DOLLAR': 'USD', 'DOLLARS': 'USD', 'USD$': 'USD',
    'EUR': 'EUR', 'EURO': 'EUR', 'EUROS': 'EUR', '€': 'EUR',
    'BRL': 'BRL', 'REAL': 'BRL', 'REALES': 'BRL', 'REAIS': 'BRL', 'R$': 'BRL',
    'UYU': 'UYU', 'PESO URUGUAYO': 'UYU', 'PESOS URUGUAYOS': 'UYU', '$U': 'UYU',
    'CLP': 'CLP', 'PESO CHILENO': 'CLP', 'PESOS CHILENOS': 'CLP',
    'COP': 'COP', 'PESO COLOMBIANO': 'COP', 'PESOS COLOMBIANOS': 'COP',
    'PYG': 'PYG', 'GUARANI': 'PYG', 'GUARANIES': 'PYG', 'GUARANÍ': 'PYG', 'GUARANÍES': 'PYG', 'GS': 'PYG', '₲': 'PYG',
    'MXN': 'MXN', 'PESO MEXICANO': 'MXN', 'PESOS MEXICANOS': 'MXN'
  };
  if (MAPA[s]) return MAPA[s];
  return s; // si ya es un código (ej: JPY) o algo desconocido, lo deja en mayúsculas
}

function agregarAviso_(estado, aviso) { return estado === 'OK' ? ('Revisar: ' + aviso) : (estado + '; ' + aviso); }

// Devuelve el texto listo para escribir en la planilla. Si empieza con = + - o @, le antepone un
// apóstrofo (Sheets no lo muestra) para que quede como TEXTO y no se interprete como fórmula o número.
function textoSeguro_(v) {
  const s = String(v == null ? '' : v);
  return /^\s*[=+\-@]/.test(s) ? "'" + s : s;
}

function limpiarNombre_(t) {
  return String(t).replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}


// ─────────────────────────────────────────────────────────────────────────
//  5) Desplegable de EVENTO (CCO) en las planillas
//     Cada planilla tiene una solapa OCULTA "_listas" con los eventos de la planilla matriz
//     (los mismos que muestra la app). La columna EVENTO (CCO) toma su desplegable de ahí.
//     La lista se mantiene al día sola cada vez que cambia la matriz (ver activarActualizacionAutomatica_).
//     NUNCA se cambian los datos ya cargados: un evento que no esté en la matriz queda como está, con aviso.
//
//  ★ UN SOLO PASO para las planillas que ya existen: elegí "instalarDesplegables" en la lista de
//    arriba del editor y tocá ▶ Ejecutar (aceptá los permisos que pida Google). Hace todo solo:
//    pone el desplegable en todas las planillas y deja andando la actualización automática.
//    Si son muchas planillas, sigue sola al minuto. Se puede correr de nuevo sin problema.
//  (Opcional) revisarPlanillas() → solo muestra un informe, no cambia nada.
// ─────────────────────────────────────────────────────────────────────────
const HOJA_LISTAS = '_listas';
const PROP_HASH_CCOS = 'CCOS_HASH';
const PROP_INSTALAR_DESDE = 'CCO_INSTALAR_DESDE';
const PROP_INSTALAR_ERRORES = 'CCO_INSTALAR_ERRORES';

function instalarDesplegables() {
  activarActualizacionAutomatica_();
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(PROP_INSTALAR_DESDE);
  props.setProperty(PROP_INSTALAR_ERRORES, '0');
  const res = continuarInstalacionDesplegables();
  Logger.log(informeCCO_('INSTALACIÓN del desplegable', res) + '\n\n' + (res.pendientes
    ? '⏳ Son muchas planillas: las que faltan se hacen solas en un minuto. No tenés que hacer nada más.'
    : '✅ Listo. No tenés que hacer nada más.'));
}

// Sigue la instalación donde quedó. La llama un disparador de un solo uso cuando no alcanzó el tiempo.
function continuarInstalacionDesplegables() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'continuarInstalacionDesplegables') ScriptApp.deleteTrigger(t);
  });
  const props = PropertiesService.getScriptProperties();
  const res = recorrerPlanillas_('aplicar', CONFIG.ROOT_FOLDER_ID, props.getProperty(PROP_INSTALAR_DESDE) || '');
  const errores = Number(props.getProperty(PROP_INSTALAR_ERRORES) || 0) + res.errores.length;
  if (res.pendientes) {
    props.setProperty(PROP_INSTALAR_DESDE, res.ultimoId);
    props.setProperty(PROP_INSTALAR_ERRORES, String(errores));
    ScriptApp.newTrigger('continuarInstalacionDesplegables').timeBased().after(60 * 1000).create();
  } else {
    props.deleteProperty(PROP_INSTALAR_DESDE);
    props.deleteProperty(PROP_INSTALAR_ERRORES);
    if (!errores) props.setProperty(PROP_HASH_CCOS, res.hash); // si hubo errores, la revisión de cada hora lo completa
  }
  return res;
}

function revisarPlanillas() {
  Logger.log(informeCCO_('REVISIÓN (no se cambió nada)', recorrerPlanillas_('informar', CONFIG.ROOT_FOLDER_ID, '')));
}

// Activa la actualización automática de la lista: apenas se edita la planilla matriz y, por las dudas, cada hora.
function activarActualizacionAutomatica_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sincronizarListaDeEventos') ScriptApp.deleteTrigger(t);
  });
  const msg = [];
  try {
    ScriptApp.newTrigger('sincronizarListaDeEventos').forSpreadsheet(CONFIG.INFO_SHEET_ID).onChange().create();
    msg.push('✓ Se actualiza al editar la planilla matriz.');
  } catch (e) {
    msg.push('✗ No se pudo activar "al editar la matriz" (' + e.message + '). Igual queda la actualización de cada hora.');
  }
  ScriptApp.newTrigger('sincronizarListaDeEventos').timeBased().everyHours(1).create();
  msg.push('✓ Se revisa además cada hora, por las dudas.');
  Logger.log(msg.join('\n'));
}

// La llaman los disparadores. Si la lista de eventos de la matriz no cambió, no hace nada.
function sincronizarListaDeEventos() {
  const lock = LockService.getUserLock(); // aparte del candado de la app: nunca demora una carga de gastos
  if (!lock.tryLock(1000)) return;        // ya hay una actualización en curso
  try {
    const props = PropertiesService.getScriptProperties();
    const lista = leerCCOs_(), hash = hashLista_(lista);
    if (props.getProperty(PROP_HASH_CCOS) === hash) return;
    try { CacheService.getScriptCache().remove(CACHE_OPCIONES); } catch (e) {} // la app también ve el cambio al instante
    const t0 = Date.now(), archivos = listarPlanillas_(CONFIG.ROOT_FOLDER_ID);
    let completo = true;
    for (var i = 0; i < archivos.length; i++) {
      if (Date.now() - t0 > 5 * 60 * 1000) { completo = false; break; } // sigue en la próxima corrida
      try { asegurarListas_(SpreadsheetApp.open(archivos[i]), lista, hash); } catch (e) { completo = false; }
    }
    if (completo) props.setProperty(PROP_HASH_CCOS, hash);
  } finally {
    lock.releaseLock();
  }
}

// Al guardar un gasto: se asegura de que esa planilla tenga la lista y el desplegable. Nunca frena la carga.
function prepararCCO_(ss, hoja) {
  try {
    let listas = ss.getSheetByName(HOJA_LISTAS);
    if (!listas || String(listas.getRange('B1').getValue()) === '') {
      const op = cacheLeer_(CACHE_OPCIONES);
      const lista = (op && op.ccos && op.ccos.length) ? op.ccos : leerCCOs_();
      asegurarListas_(ss, lista, hashLista_(lista));
      listas = ss.getSheetByName(HOJA_LISTAS);
    }
    const c = columnaCCO_(hoja);
    if (c && !tieneDesplegableCCO_(hoja, c)) aplicarDesplegableCCO_(hoja, c, listas.getRange('A2:A'));
  } catch (e) {
    console.log('prepararCCO_: ' + e.message);
  }
}

// Crea o actualiza la solapa oculta con la lista de eventos. Devuelve true si escribió algo.
function asegurarListas_(ss, lista, hash) {
  let h = ss.getSheetByName(HOJA_LISTAS), nueva = false;
  if (!h) {
    h = ss.insertSheet(HOJA_LISTAS, ss.getNumSheets());
    h.getRange('A1').setValue('EVENTOS (CCO) — se actualiza sola desde la planilla matriz. No editar.').setFontWeight('bold');
    h.setColumnWidth(1, 380);
    try { h.protect().setDescription('Lista de eventos de la app de Rendiciones').setWarningOnly(true); } catch (e) {}
    h.hideSheet();
    nueva = true;
  }
  if (!nueva && String(h.getRange('B1').getValue()) === hash) return false;
  if (h.getMaxRows() < lista.length + 1) h.insertRowsAfter(h.getMaxRows(), lista.length + 1 - h.getMaxRows());
  if (h.getMaxRows() > 1) h.getRange(2, 1, h.getMaxRows() - 1, 1).clearContent();
  if (lista.length) h.getRange(2, 1, lista.length, 1).setNumberFormat('@').setValues(lista.map(function (v) { return [v]; }));
  h.getRange('B1').setValue(hash).setFontColor('#ffffff'); // marca de versión de la lista (invisible)
  return true;
}

// Huella de la lista: sirve para saber si la matriz cambió sin comparar todo.
function hashLista_(lista) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, lista.join('\n'), Utilities.Charset.UTF_8);
  let hex = 'v';
  for (var i = 0; i < bytes.length; i++) hex += ('0' + ((bytes[i] + 256) % 256).toString(16)).slice(-2);
  return hex;
}

// Ubica la columna EVENTO (CCO) de una solapa de gastos por su encabezado (sirve para planillas viejas y nuevas).
// Devuelve { col, firstDataRow } o null si la solapa no es de gastos.
function columnaCCO_(hoja) {
  const nf = Math.min(15, hoja.getMaxRows()), nc = Math.min(30, hoja.getMaxColumns());
  const vals = hoja.getRange(1, 1, nf, nc).getValues();
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][0]).trim().toUpperCase() !== 'ORDEN') continue;
    for (var j = 1; j < vals[i].length; j++) {
      const t = String(vals[i][j]).trim().toUpperCase();
      if (t.indexOf('CCO') > -1 || t === 'EVENTO') return { col: j + 1, firstDataRow: i + 2 };
    }
    return null;
  }
  return null;
}

function tieneDesplegableCCO_(hoja, c) {
  const dv = hoja.getRange(c.firstDataRow, c.col).getDataValidation();
  if (!dv || dv.getCriteriaType() !== SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE) return false;
  const r = dv.getCriteriaValues()[0];
  return !!(r && r.getSheet && r.getSheet().getName() === HOJA_LISTAS);
}

// Pone el desplegable en toda la columna EVENTO (CCO), desde la primera fila de datos. No cambia ningún valor.
function aplicarDesplegableCCO_(hoja, c, rangoLista) {
  const filas = hoja.getMaxRows() - c.firstDataRow + 1;
  if (filas < 1) return;
  const regla = SpreadsheetApp.newDataValidation()
    .requireValueInRange(rangoLista, true)
    .setAllowInvalid(true) // lo que no esté en la lista se acepta igual y queda marcado para revisar
    .setHelpText('Elegí el evento de la lista o escribí para buscarlo. La lista se actualiza sola desde la planilla matriz.')
    .build();
  hoja.getRange(c.firstDataRow, c.col, filas, 1).setDataValidation(regla);
}

// Todas las planillas "Rendicion …" debajo de una carpeta (sin entrar a las carpetas de Imágenes).
function listarPlanillas_(carpetaId) {
  const out = [], pend = [DriveApp.getFolderById(carpetaId)];
  while (pend.length) {
    const f = pend.pop();
    const files = f.getFilesByType(MimeType.GOOGLE_SHEETS);
    while (files.hasNext()) { const x = files.next(); if (x.getName().indexOf('Rendicion') === 0) out.push(x); }
    const subs = f.getFolders();
    while (subs.hasNext()) { const s = subs.next(); if (s.getName() !== CONFIG.CARPETA_IMAGENES) pend.push(s); }
  }
  return out;
}

// modo 'informar': no cambia nada. modo 'aplicar': pone la lista y el desplegable donde falten.
// desdeId: para seguir donde quedó una corrida anterior (las planillas se recorren siempre en el mismo orden).
function recorrerPlanillas_(modo, carpetaId, desdeId) {
  const t0 = Date.now(), lista = leerCCOs_(), hash = hashLista_(lista), enLista = {};
  lista.forEach(function (v) { enLista[v] = true; });
  const res = { hash: hash, eventos: lista.length, planillas: 0, solapas: 0, yaTenian: 0, agregados: 0, listas: 0,
                otras: [], fueraDeLista: {}, pendientes: 0, errores: [], ultimoId: '' };
  const archivos = listarPlanillas_(carpetaId)
    .map(function (f) { return { f: f, id: f.getId() }; })
    .sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
  for (var i = 0; i < archivos.length; i++) {
    if (desdeId && archivos[i].id <= desdeId) continue; // ya hecha en una corrida anterior
    if (Date.now() - t0 > 5 * 60 * 1000) { res.pendientes = archivos.length - i; break; }
    const file = archivos[i].f;
    res.ultimoId = archivos[i].id;
    try {
      const ss = SpreadsheetApp.open(file);
      res.planillas++;
      let listas = null;
      if (modo === 'aplicar') {
        if (asegurarListas_(ss, lista, hash)) res.listas++;
        listas = ss.getSheetByName(HOJA_LISTAS);
      }
      ss.getSheets().forEach(function (hoja) {
        if (hoja.getName() === HOJA_LISTAS) return;
        const c = columnaCCO_(hoja);
        if (!c) { if (hoja.getLastRow() > 0) res.otras.push(file.getName() + ' › ' + hoja.getName()); return; }
        res.solapas++;
        const last = hoja.getLastRow();
        if (last >= c.firstDataRow) {
          hoja.getRange(c.firstDataRow, c.col, last - c.firstDataRow + 1, 1).getValues().forEach(function (f) {
            const v = String(f[0]).trim();
            if (v && !enLista[v]) res.fueraDeLista[v] = (res.fueraDeLista[v] || 0) + 1;
          });
        }
        if (tieneDesplegableCCO_(hoja, c)) { res.yaTenian++; return; }
        if (modo === 'aplicar') { aplicarDesplegableCCO_(hoja, c, listas.getRange('A2:A')); res.agregados++; }
      });
    } catch (e) {
      res.errores.push(file.getName() + ': ' + e.message);
    }
  }
  return res;
}

function informeCCO_(titulo, r) {
  const fuera = Object.keys(r.fueraDeLista);
  const L = [titulo, '',
    'Eventos en la planilla matriz: ' + r.eventos,
    'Planillas encontradas: ' + r.planillas + ' · Solapas de gastos: ' + r.solapas,
    'Ya tenían el desplegable: ' + r.yaTenian + (titulo.indexOf('REVISIÓN') === 0 ? ' · Les falta: ' + (r.solapas - r.yaTenian)
      : ' · Desplegable agregado ahora: ' + r.agregados + ' · Listas creadas/actualizadas: ' + r.listas), ''];
  L.push(fuera.length ? 'Eventos ya cargados que NO están en la matriz (quedan como están, marcados con aviso):' : 'Todos los eventos ya cargados están en la matriz.');
  fuera.forEach(function (v) { L.push('  • ' + v + '  (' + r.fueraDeLista[v] + (r.fueraDeLista[v] === 1 ? ' fila)' : ' filas)')); });
  if (r.otras.length) { L.push('', 'Solapas que no son de gastos (no se tocan):'); r.otras.forEach(function (o) { L.push('  • ' + o); }); }
  if (r.errores.length) { L.push('', 'ERRORES:'); r.errores.forEach(function (e) { L.push('  • ' + e); }); }
  if (r.pendientes) L.push('', '⏱️ Faltan ' + r.pendientes + ' planillas por el límite de tiempo de Google.');
  return L.join('\n');
}
