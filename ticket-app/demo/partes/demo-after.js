// ══ DEMO: ajustes sobre las funciones de la app (va DESPUÉS del script de la app) ══
(function(){
  var av=document.getElementById('appver'); if(av) av.textContent='Versión '+APP_VERSION+' · Demo';
  // Foto propia: se muestra la vista previa (la lectura es simulada).
  var _onFile=onFile;
  onFile=function(p,input){
    var f=input.files&&input.files[0];
    if(f&&/^image\//.test(f.type||'')) mostrarPrev(p,URL.createObjectURL(f),'Tu foto · en la demo la lectura es simulada');
    else ocultarPrev(p);
    _onFile(p,input);
  };
  var _limpiarFoto=limpiarFoto;
  limpiarFoto=function(p){ _limpiarFoto(p); ocultarPrev(p); };
  // Duplicado: la app real pregunta con confirm(); acá con un aviso propio. Al guardar, ofrece ver la planilla.
  var _guardado=guardado;
  guardado=function(p,accion,payload,r){
    if(r&&!r.ok&&r.duplicado){
      setBtns(p,false);
      demoConfirm('⚠️ Ya hay un gasto cargado con los MISMOS datos (Orden #'+r.ordenExistente+'):\n\n• Fecha: '+(payload.fecha||'-')+'\n• Proveedor: '+(payload.proveedor||'-')+
        '\n• Importe: '+(payload.importe||'-')+' '+(r.moneda||'')+'\n\n¿Querés cargarlo igual?', function(){ payload.forzar=true; enviarTicket(p,accion,payload); });
      return;
    }
    _guardado(p,accion,payload,r);
    if(r&&r.ok) demoSnack();
  };
})();
