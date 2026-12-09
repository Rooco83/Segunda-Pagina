"""Arma la DEMO de la app a partir de ../Index.html (la app real) + las piezas de partes/.

Uso:  python3 armar_demo.py   →  genera Demo-Rendiciones.html
Si cambia la app, se vuelve a correr y la demo queda al día con las mismas pantallas.
"""
import os
import re

AQUI = os.path.dirname(os.path.abspath(__file__))
P = lambda *x: os.path.join(AQUI, *x)
leer = lambda ruta: open(ruta, encoding='utf-8').read()

src = leer(P('..', 'Index.html'))
css_demo = leer(P('partes', 'demo.css'))
markup = leer(P('partes', 'demo-markup.html'))
stub = leer(P('partes', 'demo-stub.js'))
after = leer(P('partes', 'demo-after.js'))


def reemplazar(texto, viejo, nuevo, veces=1):
    assert texto.count(viejo) == veces, (viejo[:70], texto.count(viejo))
    return texto.replace(viejo, nuevo)


fuentes = re.search(r'<link href="https://fonts\.googleapis\.com[^>]*>', src).group(0)
estilos = re.search(r'<style>.*?</style>', src, re.S).group(0)
cuerpo = re.search(r'<body>(.*)</body>', src, re.S).group(1)

# Barra de DEMO arriba de todo
cuerpo = '''
  <div class="demo-bar"><span>🧪 <b>DEMO</b> · datos ficticios, nada se guarda</span><button type="button" onclick="abrirPlanilla()">📊 Ver planilla</button></div>
''' + cuerpo

# Inicio: botón para ver la planilla de ejemplo
cuerpo = reemplazar(cuerpo,
    '<button class="home-btn caja" onclick="go(\'form-c\')">💵 Caja Chica</button>',
    '<button class="home-btn caja" onclick="go(\'form-c\')">💵 Caja Chica</button>\n'
    '        <button class="home-btn planilla-btn" onclick="abrirPlanilla()">📊 Ver planilla de ejemplo</button>')

# Subir comprobante: botón "factura de ejemplo" + vista previa (Tarjeta y Caja Chica)
for p in ('t', 'c'):
    cuerpo = reemplazar(cuerpo,
        '<div class="fname" id="%s_fname"></div>' % p,
        '<button type="button" class="demo-ej" onclick="elegirEjemplo(\'%s\')">🧾 Probar con una factura de ejemplo</button>\n'
        '        <div class="fname" id="%s_fname"></div>\n'
        '        <div class="demo-prev" id="%s_prev"></div>' % (p, p, p))

# Pantalla de planilla + modales, antes de los scripts
i = cuerpo.index('<script>')
cuerpo = cuerpo[:i] + markup + '\n  <script>\n' + stub + '\n  </script>\n  ' + cuerpo[i:]
j = cuerpo.rindex('</script>') + len('</script>')
cuerpo = cuerpo[:j] + '\n  <script>\n' + after + '\n  </script>\n' + cuerpo[j:]

busqueda = ('Demo navegable de la app Rendiciones Venue para cargar gastos de tarjeta y caja chica desde el celular. '
            'Se elige una factura ficticia, una IA simulada completa los datos y el gasto aparece en una planilla estilo Google Sheets. '
            'Pantallas azul marino y naranja con formulario móvil y una grilla de hoja de cálculo con totales por moneda.')

salida = ('<title>Demo Rendiciones Venue</title>\n'
          '<meta name="claude:search" content="%s">\n'
          '<meta name="color-scheme" content="light">\n'
          '<link rel="preconnect" href="https://fonts.googleapis.com">\n'
          '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n'
          '%s\n%s\n<style>\n%s</style>\n%s') % (busqueda, fuentes, estilos, css_demo, cuerpo)

open(P('Demo-Rendiciones.html'), 'w', encoding='utf-8').write(salida)
print('OK ->', P('Demo-Rendiciones.html'), len(salida), 'bytes')
