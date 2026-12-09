// ══ DEMO: reemplaza al servidor (Apps Script + Gemini) con datos ficticios en memoria ══
// Va ANTES del script de la app: la app llama a google.script.run como siempre y le contesta esto.
(function(){
  var DEMO = window.DEMO = { files:{}, cur:null, prev:'home', lecturas:{}, gen:0, ultimo:null, ejPara:null };
  var MESES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];

  // ── Datos ficticios (mismo formato que la planilla de info real) ──
  var CCOS = ['2026 Fiesta Fin de Año Banco Austral','2026 Convención Anual Laboratorio Norte','2026 Feria Gastronómica Palermo',
    '2026 Lanzamiento Bebida Citrus','2026 Activación Shopping Norte','2026 Road Show Automotriz','2026 Premios Industria Creativa',
    '2027 Congreso Médico Córdoba','2027 Verano Costa Atlántica','2027 Lanzamiento App Financiera'];
  var CUENTAS = ['Catering','Transporte y traslados','Hotelería','Producción y escenografía','Personal eventual',
    'Viáticos','Impresiones y gráfica','Alquiler de equipos','Regalos empresariales'];
  var TITULARES = [{nombre:'Ana Pérez',iniciales:'AP'},{nombre:'Martín Ruiz',iniciales:'MR'},{nombre:'Lucía Fernández',iniciales:'LF'},
    {nombre:'Diego Sosa',iniciales:'DS'},{nombre:'Carla Giménez',iniciales:'CG'}];

  function pad(n){ return ('0'+n).slice(-2); }
  function dmy(d){ return pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear(); }
  function hoy(){ var t=new Date(); return new Date(t.getFullYear(),t.getMonth(),t.getDate()); }
  function addDays(d,n){ return new Date(d.getFullYear(),d.getMonth(),d.getDate()+n); }
  function minD(a,b){ return a<b?a:b; }
  function fmtN(n){ return Number(n).toLocaleString('es-AR',{minimumFractionDigits:2,maximumFractionDigits:2}); }
  function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
  function b64(s){ return btoa(unescape(encodeURIComponent(s))); }
  function hash(s){ var h=7; for(var i=0;i<s.length;i++) h=(h*31+s.charCodeAt(i))%2147483647; return h; }
  DEMO.esc=esc; DEMO.fmtN=fmtN;

  // Vencimientos ficticios: del 21 del mes anterior al 20 del mes ("Diciembre 2026" = 21/11 al 20/12).
  function vtoDe(d){
    var y=d.getFullYear(), m=d.getMonth();
    if(d.getDate()>=21){ m++; if(m>11){ m=0; y++; } }
    return { etiqueta:MESES[m]+' '+y, anio:y, desde:new Date(m===0?y-1:y, m===0?11:m-1, 21), hasta:new Date(y,m,20) };
  }

  // ── Mismas reglas que Codigo.gs ──
  function parseFecha_(s){ var m=String(s).match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/); if(!m) return null; var y=parseInt(m[3],10); if(y<100) y+=2000; return new Date(y,parseInt(m[2],10)-1,parseInt(m[1],10)); }
  function fechaGastoDate_(s){
    var d=parseFecha_(s);
    if(!d){ var m=String(s).match(/^\s*(\d{1,2})[\/\-.](\d{1,2})\s*$/); if(m) d=new Date(2000,parseInt(m[2],10)-1,parseInt(m[1],10)); }
    if(!d) return null;
    var h=new Date(), res=new Date(h.getFullYear(),d.getMonth(),d.getDate()), lim=new Date(h.getFullYear(),h.getMonth(),h.getDate()+31);
    return (res>lim)?new Date(h.getFullYear()-1,d.getMonth(),d.getDate()):res;
  }
  function fechaGastoStr_(s){ var d=fechaGastoDate_(s); return d?dmy(d):String(s==null?'':s).trim(); }
  function esNotaCredito_(t){ t=String(t||'').toLowerCase().replace(/\./g,'').trim(); return /nota\s*de\s*cr[ée]dito/.test(t)||t==='nc'||t==='ns'||/\bn\/?c\b/.test(t); }
  function parseImporte_(v){
    if(typeof v==='number') return v;
    var s=String(v==null?'':v).replace(/[^\d.,-]/g,''); if(s==='') return '';
    if(/^-?\d+\.\d{1,2}$/.test(s)){} else if(/^-?\d{1,3}(,\d{3})+\.\d+$/.test(s)){ s=s.replace(/,/g,''); } else { s=s.replace(/\./g,'').replace(',','.'); }
    var n=parseFloat(s); return isNaN(n)?'':n;
  }
  function normalizarMoneda_(txt){
    var s=String(txt==null?'':txt).trim().toUpperCase().replace(/\./g,'').replace(/\s+/g,' ');
    if(!s) return 'ARS';
    var M={'PESO':'ARS','PESOS':'ARS','$':'ARS','AR$':'ARS','US$':'USD','U$S':'USD','U$D':'USD','DOLAR':'USD','DOLARES':'USD','DÓLAR':'USD','DÓLARES':'USD',
      'EURO':'EUR','EUROS':'EUR','€':'EUR','REAL':'BRL','REALES':'BRL','R$':'BRL','GUARANI':'PYG','GUARANIES':'PYG','GS':'PYG','PESO MEXICANO':'MXN','PESOS MEXICANOS':'MXN'};
    return M[s]||s;
  }
  function agregarAviso_(e,a){ return e==='OK'?('Revisar: '+a):(e+'; '+a); }
  function solapaParaFecha_(s){ var p=fechaGastoDate_(s), f=p||hoy(), v=vtoDe(f); return {solapa:v.etiqueta, enVto:true, fechaOk:!!p, anio:v.anio}; }

  // ── "Guardar el gasto": arma carpeta/planilla/solapa en memoria, igual que procesarTicket ──
  function procesar(p, seed){
    var esT=(p.tipo==='tarjeta'), key, nombre, ruta, ctx, solapa, fechaIleg=false;
    if(esT){
      if(!p.iniciales) return {ok:false,error:'Elegí un titular de tarjeta.'};
      var info=solapaParaFecha_(p.fecha), anual=info.anio>=2027;
      solapa=info.solapa; fechaIleg=!info.fechaOk;
      key='T|'+p.iniciales+(anual?'|'+info.anio:''); nombre='Rendicion '+p.iniciales+(anual?' '+info.anio:'');
      ruta=['Rendiciones','Tarjeta',p.iniciales].concat(anual?[String(info.anio)]:[]); ctx=p.titular||'';
    } else {
      if(!p.cco) return {ok:false,error:'Elegí el evento (CCO).'};
      key='C|'+p.cco; nombre='Rendicion '+p.cco; ruta=['Rendiciones','Caja Chica',p.cco]; ctx=p.cco; solapa='Gastos';
    }
    var f=DEMO.files[key]||(DEMO.files[key]={key:key,tipo:esT?'t':'c',nombre:nombre,ruta:ruta,ctx:ctx,solapas:{}});
    var h=f.solapas[solapa]||(f.solapas[solapa]={nombre:solapa,rows:[],entregado:'',monEnt:'ARS'});
    var esDevol=esT&&(p.devolucion===true||esNotaCredito_(p.tipoComprobante));
    var imp=parseImporte_(p.importe); if(esDevol&&imp>0) imp=-imp;
    var mon=normalizarMoneda_(p.moneda), fecha=fechaGastoStr_(p.fecha), provN=String(p.proveedor||'').trim().toLowerCase(), dup=null;
    h.rows.forEach(function(r){ if(!dup&&r.fecha===fecha&&String(r.prov).trim().toLowerCase()===provN&&(Number(r.imp)||0)===imp&&r.mon===mon) dup=String(r.orden); });
    if(dup&&!p.forzar) return {ok:false,duplicado:true,ordenExistente:dup,moneda:mon};
    var orden=1+h.rows.reduce(function(m,r){ return Math.max(m,r.orden); },0), estado='OK';
    if(dup) estado=agregarAviso_(estado,'posible duplicado del #'+dup);
    if(!p.importe) estado=agregarAviso_(estado,'sin importe');
    if(fechaIleg) estado=agregarAviso_(estado,'no se pudo leer la fecha — revisá la solapa');
    if(esDevol) estado=(estado==='OK')?'Devolución (Nota de crédito)':('Devolución; '+estado);
    var archivo;
    if(p.imagenBase64){ archivo={tipo:'img',url:'data:'+(p.mimeType||'image/jpeg')+';base64,'+p.imagenBase64}; }
    else {
      archivo={tipo:'txt',texto:'CARGA MANUAL (sin comprobante)\nTipo: '+(p.tipoComprobante||'-')+'\nFecha: '+(p.fecha||'-')+'\nProveedor: '+(p.proveedor||'-')+
        '\nImporte: '+(p.importe||'-')+' '+(p.moneda||'')+'\nQuién hizo el gasto: '+(p.quienGasto||'-')+'\nComentario: '+(p.comentario||'-')};
      estado=agregarAviso_(estado,'sin comprobante (carga manual)');
    }
    h.rows.push({orden:orden,fecha:fecha,tipo:p.tipoComprobante||'',prov:p.proveedor||'',imp:imp,mon:mon,titular:p.titular||'',cco:p.cco||'',
      cuenta:p.cuenta||'',desc:p.descripcion||'',quien:p.quienGasto||'',com:p.comentario||'',archivo:archivo,
      cargado:seed?seed.cargado:new Date(),estado:estado,rojo:!!(dup||fechaIleg)});
    DEMO.ultimo={key:key,solapa:solapa,orden:orden};
    return {ok:true,orden:String(orden).padStart(4,'0'),tipo:p.tipo,titular:p.titular||'',cco:p.cco||'',solapa:solapa,moneda:mon,estado:estado};
  }

  // ── Comprobantes ficticios dibujados (SVG) ──
  function T(x,y,s,o){ o=o||{}; return '<text x="'+x+'" y="'+y+'" font-size="'+(o.fs||11)+'"'+(o.b?' font-weight="700"':'')+(o.a?' text-anchor="'+o.a+'"':'')+
    (o.tl?' textLength="'+o.tl+'" lengthAdjust="spacingAndGlyphs"':'')+(o.i?' font-style="italic"':'')+' fill="'+(o.c||'#1f1f1f')+'">'+esc(s)+'</text>'; }
  function barras(x,y,w,h,seed){ var o='', s=seed||99, cx=x; while(cx<x+w){ s=s*16807%2147483647; var bw=1+s%3; if(s%5) o+='<rect x="'+cx+'" y="'+y+'" width="'+bw+'" height="'+h+'" fill="#222"/>'; cx+=bw+1; } return o; }
  function sim(m){ return m==='USD'?'US$':(m==='ARS'?'$':m); }
  function facturaBody(d){
    var nc=d.kind==='nc', cod=(nc?{A:'03',B:'08',C:'13'}:{A:'01',B:'06',C:'11'})[d.letra]||'06', o='';
    o+='<rect x="50" y="34" width="500" height="692" fill="#fdfdfb" filter="url(#sh)"/>';
    o+='<rect x="70" y="56" width="460" height="120" fill="none" stroke="#333" stroke-width="1.2"/><line x1="300" y1="108" x2="300" y2="176" stroke="#333"/>';
    o+='<rect x="276" y="56" width="48" height="52" fill="#fff" stroke="#333" stroke-width="1.2"/>'+T(300,90,d.letra,{fs:32,b:1,a:'middle'})+T(300,102,'COD. '+cod,{fs:8,a:'middle'});
    o+=T(84,84,d.prov,{fs:14,b:1,tl:d.prov.length>21?184:0})+T(84,104,d.dir,{fs:10,c:'#444'})+T(84,120,'IVA Responsable Inscripto',{fs:10,c:'#444'})+T(84,136,'Tel. 011 4555-'+(1000+hash(d.prov)%8999),{fs:10,c:'#444'});
    o+=T(338,84,nc?'NOTA DE CRÉDITO':'FACTURA',{fs:nc?16:20,b:1})+T(338,104,'Nº '+d.nro,{fs:11})+T(338,120,'Fecha: '+d.fecha,{fs:11,b:1});
    o+=T(312,142,'CUIT: '+d.cuit,{fs:9.5,c:'#444'})+T(312,156,'Ing. Brutos: '+d.cuit,{fs:9.5,c:'#444'})+T(312,170,'Inicio de actividades: 01/03/2011',{fs:9.5,c:'#444'});
    o+='<rect x="70" y="190" width="460" height="64" fill="none" stroke="#333"/>'+T(84,210,'Cliente: POLENTA S.R.L.',{fs:11,b:1})+T(84,227,'CUIT: 33-70904282-9 · IVA Responsable Inscripto',{fs:10})+T(84,243,'Domicilio: Zapiola 1085, CABA · Condición de venta: Contado',{fs:10});
    o+='<rect x="70" y="272" width="460" height="24" fill="#ecebe6"/>'+T(84,288,'Descripción',{fs:10,b:1})+T(400,288,'Cant.',{fs:10,b:1,a:'middle'})+T(518,288,'Importe',{fs:10,b:1,a:'end'});
    var y=318; d.items.forEach(function(it){ o+=T(84,y,it[0],{fs:10.5})+T(400,y,String(it[1]),{fs:10.5,a:'middle'})+T(518,y,fmtN(it[1]*it[2]),{fs:10.5,a:'end'}); y+=24; });
    o+='<line x1="70" y1="'+(y-10)+'" x2="530" y2="'+(y-10)+'" stroke="#bbb"/>';
    if(d.letra==='A'){ o+=T(420,560,'Neto gravado',{fs:10,a:'end',c:'#444'})+T(518,560,fmtN(d.total/1.21),{fs:10,a:'end'})+T(420,576,'IVA 21%',{fs:10,a:'end',c:'#444'})+T(518,576,fmtN(d.total-d.total/1.21),{fs:10,a:'end'}); }
    else { o+=T(420,570,'Subtotal',{fs:10,a:'end',c:'#444'})+T(518,570,fmtN(d.total),{fs:10,a:'end'}); }
    o+='<rect x="318" y="590" width="212" height="42" fill="#efeee9" stroke="#333"/>'+T(332,617,'TOTAL',{fs:13,b:1})+T(518,618,sim(d.moneda)+' '+fmtN(d.total),{fs:17,b:1,a:'end'});
    o+=T(84,668,'CAE Nº 7'+(100000000000+hash(d.nro+d.prov)%899999999999),{fs:9.5})+T(84,683,'Vto. de CAE: '+d.fecha,{fs:9.5})+T(84,700,'Comprobante autorizado',{fs:8.5,c:'#777',i:1});
    return o+barras(330,656,198,40,hash(d.nro));
  }
  function invoiceBody(d){
    var o='<rect x="50" y="34" width="500" height="692" fill="#fdfdfb" filter="url(#sh)"/><rect x="50" y="34" width="500" height="84" fill="#1e3a34"/>';
    o+=T(78,74,d.prov.toUpperCase(),{fs:20,b:1,c:'#fff'})+T(78,97,d.dir,{fs:10,c:'#cfe3dc'})+T(522,74,'INVOICE',{fs:18,b:1,a:'end',c:'#fff'})+T(522,97,'# '+d.nro,{fs:10,a:'end',c:'#cfe3dc'});
    o+=T(78,152,'Bill to',{fs:10,c:'#777'})+T(78,170,'Polenta S.R.L. (Venue)',{fs:12,b:1})+T(78,186,'Zapiola 1085, Buenos Aires, Argentina',{fs:10});
    o+=T(522,152,'Date',{fs:10,a:'end',c:'#777'})+T(522,170,d.fecha,{fs:12,b:1,a:'end'});
    o+='<line x1="78" y1="226" x2="522" y2="226" stroke="#1e3a34" stroke-width="1.5"/>'+T(78,218,'Description',{fs:10,b:1})+T(370,218,'Qty',{fs:10,b:1,a:'middle'})+T(440,218,'Unit',{fs:10,b:1,a:'end'})+T(522,218,'Amount',{fs:10,b:1,a:'end'});
    var y=252; d.items.forEach(function(it){ o+=T(78,y,it[0],{fs:10.5})+T(370,y,String(it[1]),{fs:10.5,a:'middle'})+T(440,y,it[2].toFixed(2),{fs:10.5,a:'end'})+T(522,y,(it[1]*it[2]).toFixed(2),{fs:10.5,a:'end'}); y+=26; });
    o+='<line x1="300" y1="'+(y)+'" x2="522" y2="'+(y)+'" stroke="#bbb"/>'+T(400,y+30,'TOTAL USD',{fs:13,b:1,a:'end'})+T(522,y+31,d.total.toFixed(2),{fs:17,b:1,a:'end'});
    return o+T(78,650,'Paid by AMEX ···· 1008',{fs:10,c:'#555'})+T(78,668,'Thank you for staying with us.',{fs:10,c:'#555',i:1});
  }
  function ticketBody(d){
    var lines=[], y=78, o='', mono=' font-family="Courier New, monospace"';
    function L(txt,opt){ opt=opt||{}; lines.push({t:txt,o:opt}); }
    L(d.prov.toUpperCase(),{b:1,fs:15}); L('CUIT '+d.cuit); L(d.dir); L('------------------------------');
    L('Fecha '+d.fecha+'   '+pad(8+hash(d.prov)%10)+':'+pad(hash(d.nro)%60)); L('Ticket Nº '+d.nro); L('------------------------------');
    d.items.forEach(function(it){ L(it[0],{al:'s'}); L(sim(d.moneda)+' '+fmtN(it[1]*it[2]),{al:'e'}); });
    L('------------------------------'); L('TOTAL',{al:'s',b:1,fs:15,keep:1}); L(sim(d.moneda)+' '+fmtN(d.total),{al:'e',b:1,fs:17}); L(' '); L('Pago: AMEX'); L('¡GRACIAS POR SU VISITA!');
    var bot=y+lines.length*22+14, zz='';
    for(var x=425;x>175;x-=12.5){ zz+=' L'+(x-6.25)+' '+(bot+8)+' L'+(x-12.5)+' '+bot; }
    o+='<path d="M175 40 H425 V'+bot+zz+' Z" fill="#fbfbf6" filter="url(#sh)"/>';
    lines.forEach(function(l,i){
      var yy=y+i*22, a=l.o.al==='s'?'start':(l.o.al==='e'?'end':'middle'), xx=l.o.al==='s'?192:(l.o.al==='e'?408:300);
      if(l.o.keep) yy+=14;
      o+='<text x="'+xx+'" y="'+yy+'" text-anchor="'+a+'" font-size="'+(l.o.fs||11)+'"'+(l.o.b?' font-weight="700"':'')+mono+' fill="#222">'+esc(l.t)+'</text>';
    });
    return o;
  }
  function svgDoc(d){
    var body=d.kind==='ticket'?ticketBody(d):(d.kind==='invoice'?invoiceBody(d):facturaBody(d));
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 760" width="600" height="760" font-family="Arial, Helvetica, sans-serif">'+
      '<defs><filter id="sh" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-opacity=".3"/></filter>'+
      (d.blur?'<filter id="bl"><feGaussianBlur stdDeviation="3.6"/></filter>':'')+'</defs><rect width="600" height="760" fill="#bdb6aa"/>'+
      '<g transform="rotate('+(d.rot||-1.6)+' 300 380)"'+(d.blur?' filter="url(#bl)"':'')+'>'+body+'</g></svg>';
  }
  var DIRS={'Catering Los Robles S.A.':'Av. Cabildo 2450, CABA','Imprenta Gráfica Sur SRL':'Av. Caseros 3120, CABA','Remises Belgrano':'Juramento 2101, CABA',
    'Hotel Andino Suites':'Av. Providencia 1550 · Santiago, Chile','Cafetería La Esquina':'Gorriti 4790, CABA','Parrilla Don Tito':'Av. Costanera Norte 5100, CABA',
    'Estacionamiento Dársena Norte':'Av. Madero 900, CABA','Librería Arcoíris':'Av. Santa Fe 3301, CABA','Ferretería El Tornillo':'Honduras 5210, CABA',
    'Hielo Polar':'Av. Warnes 1820, CABA','Fletes Rápidos Sur':'Av. Montes de Oca 1430, CABA','Kiosco La Parada':'Thames 1640, CABA','Gráfica Express':'Av. Córdoba 4870, CABA'};
  function cuitDe(p){ return '30-7'+String(1000000+hash(p)%8999999)+'-'+(hash(p+'x')%10); }
  function nroDe(p,i){ return '000'+(2+hash(p)%7)+'-000'+String(10000+(hash(p)+i*37)%89999); }
  function doc(o){
    var d={kind:o.kind||'factura',letra:o.letra||'B',prov:o.prov,dir:DIRS[o.prov]||'CABA',cuit:cuitDe(o.prov),fecha:o.fecha,nro:o.nro||nroDe(o.prov,o.i||0),
      moneda:o.moneda||'ARS',total:o.total,items:o.items||[[o.item||'Varios',1,o.total]],blur:o.blur,rot:o.rot};
    if(d.kind==='invoice') d.nro='HA-'+(20000+hash(o.fecha)%9999);
    return d;
  }

  // Comprobantes para "Probar con una factura de ejemplo"
  var H=hoy();
  var EJ=[
    {id:'cat',titulo:'Factura B · Catering',sub:'Pesos · la IA completa todo',archivo:'factura_catering.jpg',
      doc:doc({prov:'Catering Los Robles S.A.',fecha:dmy(addDays(H,-2)),total:438600,items:[['Servicio de catering 120 personas',1,312000],['Bebidas sin alcohol',1,54600],['Personal de servicio (6 mozos)',1,72000]]}),
      read:{ok:true,tipoComprobante:'Factura B',fecha:dmy(addDays(H,-2)),proveedor:'Catering Los Robles S.A.',importe:438600,moneda:'ARS'}},
    {id:'hotel',titulo:'Invoice · Hotel en Chile',sub:'Dólares · detecta la moneda',archivo:'invoice_hotel.pdf',
      doc:doc({kind:'invoice',prov:'Hotel Andino Suites',fecha:dmy(addDays(H,-4)),moneda:'USD',total:385,items:[['Room · Deluxe (2 nights)',2,160],['Breakfast',2,25],['City tax',1,15]]}),
      read:{ok:true,tipoComprobante:'Factura del exterior',fecha:dmy(addDays(H,-4)),proveedor:'Hotel Andino Suites',importe:385,moneda:'USD'}},
    {id:'nc',titulo:'Nota de crédito',sub:'En Tarjeta se marca como devolución y resta',archivo:'nota_credito.jpg',
      doc:doc({kind:'nc',prov:'Imprenta Gráfica Sur SRL',fecha:dmy(addDays(H,-1)),total:24000,items:[['Bonificación s/ Factura A 0003-00014417',1,24000]],rot:1.2}),
      read:{ok:true,tipoComprobante:'Nota de crédito B',fecha:dmy(addDays(H,-1)),proveedor:'Imprenta Gráfica Sur SRL',importe:24000,moneda:'ARS'}},
    {id:'remis',titulo:'Ticket · Remís',sub:'Ticket térmico angosto',archivo:'ticket_remis.jpg',
      doc:doc({kind:'ticket',prov:'Remises Belgrano',fecha:dmy(H),total:18900,items:[['Viaje Zapiola 1085 > Aeroparque',1,18900]],rot:2}),
      read:{ok:true,tipoComprobante:'Ticket',fecha:dmy(H),proveedor:'Remises Belgrano',importe:18900,moneda:'ARS'}},
    {id:'blur',titulo:'Foto borrosa',sub:'Muestra el aviso de "No pude leer"',archivo:'foto_movida.jpg',
      doc:doc({prov:'Parrilla Don Tito',fecha:dmy(addDays(H,-3)),total:96800,item:'Cena equipo de montaje',blur:true,rot:-4}),
      read:{ok:false,error:'Gemini no pudo leer el comprobante.'}}
  ];
  var EJ_ID={};
  EJ.forEach(function(e){ e.svg=svgDoc(e.doc); e.b64=b64(e.svg); e.url='data:image/svg+xml;base64,'+e.b64; DEMO.lecturas[e.b64]=e.read; EJ_ID[e.id]=e; });
  // Si suben una foto propia, la "IA" devuelve una de estas lecturas ficticias.
  var GENERICAS=[['Ticket','Kiosco La Parada',7850],['Factura B','Ferretería El Tornillo',23400],['Factura A','Distribuidora Hielo Polar SRL',15600],['Factura B','Cafetería La Esquina',12350]];
  function lecturaGenerica(){ var g=GENERICAS[DEMO.gen++%GENERICAS.length]; return {ok:true,tipoComprobante:g[0],fecha:dmy(hoy()),proveedor:g[1],importe:g[2],moneda:'ARS'}; }

  // ── Planillas precargadas (para que la planilla de ejemplo arranque con datos) ──
  function sembrar(){
    var cur=vtoDe(H), prev=vtoDe(addDays(cur.desde,-1));
    function cuando(d,i){ return new Date(d.getFullYear(),d.getMonth(),d.getDate(),9+i%9,(i*17)%60,(i*29)%60); }
    var AP={tipo:'tarjeta',iniciales:'AP',titular:'Ana Pérez'};
    var FIESTA='2026 Fiesta Fin de Año Banco Austral', CONV='2026 Convención Anual Laboratorio Norte';
    var filas=[
      [prev.desde,2,{tipoComprobante:'Factura A',proveedor:'Imprenta Gráfica Sur SRL',importe:184500,cco:FIESTA,cuenta:'Impresiones y gráfica',quienGasto:'Ana Pérez',comentario:'Invitaciones y menús'},{letra:'A',item:'Invitaciones impresas (300 u.)'}],
      [prev.desde,5,{tipoComprobante:'Ticket',proveedor:'Remises Belgrano',importe:18900,cco:FIESTA,cuenta:'Transporte y traslados',quienGasto:'Ana Pérez',comentario:''},{kind:'ticket',item:'Viaje Zapiola 1085 > Puerto Madero'}],
      [prev.desde,9,{tipoComprobante:'Factura B',proveedor:'Cafetería La Esquina',importe:12350,cco:CONV,cuenta:'Viáticos',quienGasto:'Tomás Herrera',comentario:'Reunión con cliente'},{item:'Desayuno de trabajo (4)'}],
      [prev.desde,14,{tipoComprobante:'Factura del exterior',proveedor:'Hotel Andino Suites',importe:385,moneda:'USD',cco:CONV,cuenta:'Hotelería',quienGasto:'Ana Pérez',comentario:'Scouting de sede'},{kind:'invoice',items:[['Room · Deluxe (2 nights)',2,160],['Breakfast',2,25],['City tax',1,15]]}],
      [prev.desde,17,{tipoComprobante:'Nota de crédito B',proveedor:'Imprenta Gráfica Sur SRL',importe:24000,cco:FIESTA,cuenta:'Impresiones y gráfica',quienGasto:'Ana Pérez',comentario:'Error en 40 invitaciones'},{kind:'nc',item:'Bonificación s/ Factura A 0003-00014417'}],
      [prev.desde,5,{tipoComprobante:'Ticket',proveedor:'Remises Belgrano',importe:18900,cco:FIESTA,cuenta:'Transporte y traslados',quienGasto:'Ana Pérez',comentario:'Lo subí dos veces'},{kind:'ticket',item:'Viaje Zapiola 1085 > Puerto Madero'}],
      [cur.desde,1,{tipoComprobante:'Factura B',proveedor:'Parrilla Don Tito',importe:96800,cco:FIESTA,cuenta:'Catering',quienGasto:'Ana Pérez',comentario:'Cena equipo de montaje'},{item:'Cena equipo de montaje (8)'}],
      [cur.desde,3,{tipoComprobante:'Ticket',proveedor:'Estacionamiento Dársena Norte',importe:6500,cco:FIESTA,cuenta:'Transporte y traslados',quienGasto:'Martín Ruiz',comentario:''},{kind:'ticket',item:'Estadía 5 hs'}],
      [cur.desde,6,{tipoComprobante:'Factura B',proveedor:'Librería Arcoíris',importe:9870,cco:CONV,cuenta:'Impresiones y gráfica',quienGasto:'Ana Pérez',comentario:'Credenciales'},{item:'Porta credenciales y cintas'}]
    ];
    filas.forEach(function(f,i){
      var d=minD(addDays(f[0],f[1]),H), fecha=dmy(d), x=f[2], dd=f[3], tot=Math.abs(x.importe);
      var dc=doc({kind:dd.kind,letra:dd.letra,prov:x.proveedor,fecha:fecha,total:tot,moneda:x.moneda||'ARS',item:dd.item,items:dd.items,i:i,rot:(i%2?1.4:-1.8)});
      var p=Object.assign({},AP,x,{fecha:fecha,moneda:x.moneda||'ARS',devolucion:dd.kind==='nc',imagenBase64:b64(svgDoc(dc)),mimeType:'image/svg+xml',forzar:true});
      procesar(p,{cargado:cuando(d,i)});
    });
    var FERIA='2026 Feria Gastronómica Palermo';
    var caja=[[9,'Factura B','Ferretería El Tornillo',23400,'Producción y escenografía','Precintos, cinta y tornillería para stands','Joaquín Paz'],
      [8,'Ticket','Hielo Polar',15600,'Catering','Hielo para barras (40 bolsas)','Joaquín Paz'],
      [6,'Factura C','Fletes Rápidos Sur',45000,'Transporte y traslados','Flete de mobiliario ida y vuelta','Sofía Romero'],
      [4,'Ticket','Kiosco La Parada',7850,'Viáticos','Agua y snacks para el staff','Sofía Romero'],
      [2,'Factura B','Gráfica Express',32000,'Impresiones y gráfica','Ploteo de cartelería de precios','Joaquín Paz']];
    caja.forEach(function(c,i){
      var d=addDays(H,-c[0]), fecha=dmy(d), k=c[1]==='Ticket'?'ticket':'factura';
      var dc=doc({kind:k,letra:c[1].slice(-1),prov:c[2],fecha:fecha,total:c[3],item:c[5],i:i,rot:(i%2?-1.2:1.6)});
      procesar({tipo:'caja',cco:FERIA,cuenta:c[4],descripcion:c[5],quienGasto:c[6],comentario:'',tipoComprobante:c[1],fecha:fecha,proveedor:c[2],importe:c[3],moneda:'ARS',
        imagenBase64:b64(svgDoc(dc)),mimeType:'image/svg+xml',forzar:true},{cargado:cuando(d,i+3)});
    });
    DEMO.files['C|'+FERIA].solapas.Gastos.entregado=300000;
    DEMO.cur={key:'T|AP',solapa:prev.etiqueta};
    DEMO.ultimo=null;
  }
  sembrar();

  // ── google.script.run simulado ──
  function runner(ok,fail){ return {
    withSuccessHandler:function(f){ return runner(f,fail); },
    withFailureHandler:function(f){ return runner(ok,f); },
    getOpciones:function(){ setTimeout(function(){ if(ok) ok({ccos:CCOS.slice(),cuentas:CUENTAS.slice(),titulares:TITULARES.slice(),aviso:''}); },500); },
    leerComprobante:function(img){
      var r=DEMO.lecturas[img]; if(!r){ r=lecturaGenerica(); DEMO.lecturas[img]=r; }
      setTimeout(function(){ if(ok) ok(JSON.parse(JSON.stringify(r))); },1500+Math.random()*900);
    },
    procesarTicket:function(p){ setTimeout(function(){ var r; try{ r=procesar(p); }catch(e){ r={ok:false,error:e.message}; } if(ok) ok(r); },700); }
  }; }
  window.google={script:{run:runner(null,null)}};

  // ── Avisos dentro de la página (el navegador de la demo no muestra alert/confirm) ──
  window.alert=function(m){ document.getElementById('dAlertTxt').textContent=String(m); document.getElementById('dAlert').classList.add('show'); };
  document.getElementById('dAlertOk').onclick=function(){ document.getElementById('dAlert').classList.remove('show'); };
  window.demoConfirm=function(m,si){
    document.getElementById('dConfTxt').textContent=m; var bg=document.getElementById('dConf'); bg.classList.add('show');
    document.getElementById('dConfSi').onclick=function(){ bg.classList.remove('show'); si(); };
    document.getElementById('dConfNo').onclick=function(){ bg.classList.remove('show'); };
  };

  // ── Comprobante de ejemplo ──
  window.elegirEjemplo=function(p){
    DEMO.ejPara=p;
    document.getElementById('ejList').innerHTML=EJ.map(function(e){
      return '<button type="button" class="ej-item" data-ej="'+e.id+'"><img alt="" src="'+e.url+'"><div><b>'+esc(e.titulo)+'</b><span>'+esc(e.sub)+'</span></div></button>';
    }).join('');
    document.getElementById('dEj').classList.add('show');
  };
  window.cerrarEj=function(){ document.getElementById('dEj').classList.remove('show'); };
  document.getElementById('ejList').addEventListener('click',function(ev){ var b=ev.target.closest('[data-ej]'); if(b) usarEjemplo(DEMO.ejPara,b.getAttribute('data-ej')); });
  function usarEjemplo(p,id){
    cerrarEj(); var e=EJ_ID[id]; if(!e||!p) return;
    limpiarFoto(p);
    var tk=++st[p].seq;
    document.getElementById(p+'_fname').innerHTML='✓ '+escapeHtml_(e.archivo)+' <span class="cancelx" title="Cancelar este comprobante" onclick="cancelarComprobante(\''+p+'\')">✕</span>';
    mostrarPrev(p,e.url,'Comprobante ficticio · tocalo para agrandarlo');
    enviarAGemini(p,e.b64,'image/svg+xml',tk);
  }
  window.mostrarPrev=function(p,url,cap){
    var el=document.getElementById(p+'_prev'); if(!el) return;
    el.innerHTML='<img alt="Comprobante subido"><small></small>';
    el.querySelector('img').src=url; el.querySelector('small').textContent=cap||'';
    el.querySelector('img').onclick=function(){ abrirVer({tipo:'img',url:url}); };
    el.style.display='block';
  };
  window.ocultarPrev=function(p){ var el=document.getElementById(p+'_prev'); if(el){ el.style.display='none'; el.innerHTML=''; } };
  window.abrirVer=function(a){
    var b=document.getElementById('dVerBody');
    if(a.tipo==='img'){ b.innerHTML='<img alt="Comprobante">'; b.querySelector('img').src=a.url; }
    else { b.innerHTML='<pre class="dver-txt"></pre>'; b.querySelector('pre').textContent=a.texto; }
    document.getElementById('dVer').classList.add('show');
  };
  window.cerrarVer=function(){ document.getElementById('dVer').classList.remove('show'); };
  document.getElementById('dVer').addEventListener('click',function(ev){ if(ev.target===this) cerrarVer(); });

  // ── Planilla estilo Google Sheets ──
  var ENC_T=['ORDEN','FECHA','TIPO COMPROBANTE','PROVEEDOR','IMPORTE','MONEDA','TITULAR','EVENTO (CCO)','CUENTA','QUIEN HIZO EL GASTO','COMENTARIO','IMAGEN','CARGADO','ESTADO'];
  var ENC_C=['ORDEN','FECHA','TIPO COMPROBANTE','PROVEEDOR','IMPORTE','MONEDA','EVENTO (CCO)','CUENTA','DESCRIPCION','QUIEN HIZO EL GASTO','COMENTARIO','IMAGEN','CARGADO','ESTADO'];
  var ANCHO={'ORDEN':58,'FECHA':95,'TIPO COMPROBANTE':120,'PROVEEDOR':150,'IMPORTE':115,'MONEDA':70,'TITULAR':140,'EVENTO (CCO)':175,'CUENTA':150,'DESCRIPCION':170,
    'QUIEN HIZO EL GASTO':140,'COMENTARIO':160,'IMAGEN':120,'CARGADO':120,'ESTADO':120};
  var MONEDAS=['ARS','USD','PYG','MXN','EUR','CLP','BRL'];
  function totales(h){ var orden=[], sum={}; h.rows.forEach(function(r){ if(r.mon==='') return; if(!(r.mon in sum)){ sum[r.mon]=0; orden.push(r.mon); } sum[r.mon]+=Number(r.imp)||0; });
    return '💰  TOTAL GASTADO:      '+orden.map(function(m){ return m+' '+fmtN(sum[m]); }).join('        '); }
  function saldo(h){ if(h.entregado===''||!h.monEnt) return ''; var g=0; h.rows.forEach(function(r){ if(r.mon===h.monEnt) g+=Number(r.imp)||0; }); return fmtN(h.entregado-g); }
  function cargadoTxt(d){ return d.getDate()+'/'+(d.getMonth()+1)+'/'+d.getFullYear()+' '+d.getHours()+':'+pad(d.getMinutes())+':'+pad(d.getSeconds()); }
  function fxTot(FD){ return '="💰  TOTAL GASTADO:      "&IFERROR(TEXTJOIN("        ";TRUE;MAP(UNIQUE(FILTER($F$'+FD+':$F;$F$'+FD+':$F<>""));LAMBDA(c;c&" "&TEXT(SUMIF($F$'+FD+':$F;c;$E$'+FD+':$E);"#,##0.00"))));"")'; }
  var FX_SALDO='=IF(OR($C$6="";$D$6="");"";$C$6-SUMIF($F$10:$F;$D$6;$E$10:$E))';

  window.renderPlanilla=function(){
    var f=DEMO.files[DEMO.cur.key]; var sols=Object.keys(f.solapas);
    if(sols.indexOf(DEMO.cur.solapa)<0) DEMO.cur.solapa=sols[sols.length-1];
    var h=f.solapas[DEMO.cur.solapa], esC=f.tipo==='c', enc=esC?ENC_C:ENC_T, n=enc.length, FD=esC?10:8;
    var gT=[], gC=[]; Object.keys(DEMO.files).forEach(function(k){ (DEMO.files[k].tipo==='c'?gC:gT).push(DEMO.files[k]); });
    function chip(x){ return '<button class="pl-chip'+(x.key===f.key?' on':'')+'" data-key="'+esc(x.key)+'">'+esc(x.nombre)+'</button>'; }
    document.getElementById('plFiles').innerHTML='<span class="pl-grp">💳 Tarjeta</span>'+gT.map(chip).join('')+'<span class="pl-grp">💵 Caja Chica</span>'+gC.map(chip).join('');
    document.getElementById('plRuta').textContent='📁 Drive ▸ '+f.ruta.join(' ▸ ')+' ▸ 📗 '+f.nombre+'   ·   imágenes en '+f.ruta[f.ruta.length-1]+' ▸ Imágenes'+(esC?'':' ▸ '+h.nombre);
    document.getElementById('plName').textContent=f.nombre;
    document.getElementById('plFx').textContent='';
    var W=40; enc.forEach(function(e){ W+=ANCHO[e]||120; });
    var html='<colgroup><col style="width:40px">'+enc.map(function(e){ return '<col style="width:'+(ANCHO[e]||120)+'px">'; }).join('')+'</colgroup>';
    html+='<thead><tr><th class="rn"></th>'+enc.map(function(e,i){ return '<th>'+String.fromCharCode(65+i)+'</th>'; }).join('')+'</tr></thead><tbody>';
    var R=0;
    function tr(cells,alto,cls){ R++; html+='<tr'+(cls?' class="'+cls+'"':'')+(alto?' style="height:'+alto+'px"':'')+'><td class="rn">'+R+'</td>'+cells+'</tr>'; }
    function td(v,cls,span,fx){ return '<td'+(cls?' class="'+cls+'"':'')+(span>1?' colspan="'+span+'"':'')+' data-fx="'+esc(fx!=null?fx:v)+'">'+esc(v)+'</td>'; }
    function vacias(k,cls){ var s=''; for(var i=0;i<k;i++) s+=td('',cls); return s; }
    tr(td('VENUE BRAND EXPERIENCE','nv b',3)+vacias(n-3));
    tr(td('Nombre: '+f.ctx,'nv',3)+vacias(n-3));
    tr(td('Fecha: '+(esC?'':h.nombre),'nv',3)+vacias(n-3));
    tr(vacias(n));
    tr(td('PLANILLA DE RENDICION','or b c',n));
    if(esC){
      var opts=MONEDAS.map(function(m){ return '<option'+(m===h.monEnt?' selected':'')+'>'+m+'</option>'; }).join('');
      tr(td('💵 EFECTIVO ENTREGADO','nv b c sm',2)+
        '<td class="am" data-fx="'+esc(h.entregado)+'"><input id="plEnt" class="pl-in" inputmode="decimal" aria-label="Efectivo entregado" value="'+esc(h.entregado===''?'':fmtN(h.entregado))+'"></td>'+
        '<td class="am c" data-fx="'+esc(h.monEnt)+'"><select id="plMonEnt" class="pl-sel" aria-label="Moneda entregada">'+opts+'</select></td>'+
        td('SALDO A DEVOLVER','nv b c sm',3)+'<td class="or b r" id="plSaldo" data-fx="'+esc(FX_SALDO)+'">'+esc(saldo(h))+'</td>'+vacias(n-8),30);
      tr(td('👆 Escribí lo que te dieron','ams',2)+td('monto + moneda','ams',2)+vacias(3)+td(' = entregado − gastado','hint')+vacias(n-8),20);
    }
    tr(td(totales(h),'tot',n,fxTot(FD)),40);
    tr(enc.map(function(e){ return td(e,'hd'); }).join(''),30);
    h.rows.forEach(function(r){
      var link='<td class="gr" data-fx="https://drive.google.com/file/d/1'+hash(f.key+r.orden)+'/view"><a class="lnk" href="#" data-ver="'+r.orden+'">drive.google.com/file/d/…</a></td>';
      var v=esC?[r.orden,r.fecha,r.tipo,r.prov,r.imp,r.mon,r.cco,r.cuenta,r.desc,r.quien,r.com]:[r.orden,r.fecha,r.tipo,r.prov,r.imp,r.mon,r.titular,r.cco,r.cuenta,r.quien,r.com];
      var cells=v.map(function(x,i){ return i===4?td(x===''?'':fmtN(x),'gr',1,x):td(x,'gr'); }).join('');
      cells+=link+td(cargadoTxt(r.cargado),'gr')+td(r.estado,'gr'+(r.rojo?' rj':''));
      tr(cells,0,(DEMO.cur.nuevo===r.orden?'nuevo':''));
    });
    for(var k=0;k<6;k++) tr(vacias(n,'gr'));
    var g=document.getElementById('plGrid'); g.style.width=W+'px'; g.innerHTML=html+'</tbody>';
    document.getElementById('plTabs').innerHTML='<span class="gs-tabico">＋</span><span class="gs-tabico">☰</span>'+sols.map(function(s){
      return '<button class="gs-tab'+(s===h.nombre?' on':'')+'" data-sol="'+esc(s)+'">'+esc(s)+'</button>'; }).join('');
    var ent=document.getElementById('plEnt');
    if(ent){
      ent.oninput=function(){ var x=parseImporte_(ent.value); h.entregado=(x===''?'':x); document.getElementById('plSaldo').textContent=saldo(h); };
      ent.onblur=function(){ ent.value=h.entregado===''?'':fmtN(h.entregado); };
      document.getElementById('plMonEnt').onchange=function(){ h.monEnt=this.value; document.getElementById('plSaldo').textContent=saldo(h); };
    }
    var sc=document.getElementById('plScroll'), nuevo=g.querySelector('tr.nuevo'); sc.scrollLeft=0;
    sc.scrollTop=nuevo?Math.max(0,nuevo.offsetTop-sc.clientHeight/2):0;
  };
  document.getElementById('plFiles').addEventListener('click',function(ev){
    var b=ev.target.closest('[data-key]'); if(!b) return; var k=b.getAttribute('data-key'), s=Object.keys(DEMO.files[k].solapas);
    DEMO.cur={key:k,solapa:s[s.length-1]}; renderPlanilla();
  });
  document.getElementById('plTabs').addEventListener('click',function(ev){ var b=ev.target.closest('[data-sol]'); if(!b) return; DEMO.cur.solapa=b.getAttribute('data-sol'); DEMO.cur.nuevo=null; renderPlanilla(); });
  document.getElementById('plGrid').addEventListener('click',function(ev){
    var a=ev.target.closest('[data-ver]');
    if(a){ ev.preventDefault(); var o=Number(a.getAttribute('data-ver')), h=DEMO.files[DEMO.cur.key].solapas[DEMO.cur.solapa];
      h.rows.forEach(function(r){ if(r.orden===o) abrirVer(r.archivo); }); }
    var c=ev.target.closest('td'); if(!c||c.classList.contains('rn')) return;
    var prev=this.querySelector('td.sel'); if(prev) prev.classList.remove('sel'); c.classList.add('sel');
    document.getElementById('plFx').textContent=c.getAttribute('data-fx')||'';
  });
  window.abrirPlanilla=function(key,solapa,nuevo){
    var act=document.querySelector('.screen.active'); if(act&&act.id!=='planilla'&&act.id!=='splash') DEMO.prev=act.id;
    if(key) DEMO.cur={key:key,solapa:solapa,nuevo:nuevo||null}; else DEMO.cur.nuevo=null;
    document.getElementById('dSnack').classList.remove('show');
    go('planilla'); renderPlanilla();
  };
  window.cerrarPlanilla=function(){ go(DEMO.prev||'home'); };
  window.verUltimo=function(){ var u=DEMO.ultimo; if(u) abrirPlanilla(u.key,u.solapa,u.orden); };
  var snackT=null;
  window.demoSnack=function(){ var s=document.getElementById('dSnack'); s.classList.add('show'); clearTimeout(snackT); snackT=setTimeout(function(){ s.classList.remove('show'); },9000); };
})();
