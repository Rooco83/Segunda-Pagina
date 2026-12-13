/**
 * DEMO de Rendiciones Venue — proyecto de Apps Script APARTE de la app real.
 * No usa Gemini, ni Drive, ni planillas: todo es ficticio y vive en el navegador.
 *
 * Armado: proyecto nuevo en script.google.com → pegar este código en Código.gs →
 * archivo HTML nuevo llamado "Demo" con el contenido de Demo-Rendiciones.html →
 * Implementar → Nueva implementación → Aplicación web → Quién tiene acceso: "Cualquier usuario".
 */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Demo')
    .setTitle('Demo Rendiciones Venue')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1');
}
