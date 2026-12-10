# Pdefinitive — Brief de producto

> **Rol en SDD:** visión, alcance y fases. Las specs de cada funcionalidad (`specs/NNN-*/spec.md`) salen de aquí.
> **Estado:** v1.1 (2026-12-10).

## 1. Visión
Un lector de PDF gratuito, libre (MIT) y rápido, igual en Windows, Mac, Linux y la web. Muestra el PDF tal cual, sin reformatear, y cubre lo que la mayoría hace con Adobe: leer, buscar, subrayar, anotar, rellenar, firmar y organizar páginas. Todo se guarda dentro del propio PDF, en formato estándar.

Se distingue por tres cosas: la misma aplicación en todas partes, una interfaz que no agobia y, en la fase 2 (opcional), convertir las notas en apuntes.

**Público:** cualquiera que lea, estudie o firme PDF y quiera algo mejor y más limpio que Adobe Reader, sin cuentas ni nube.

## 2. Fases
- **Fase 1 — Lector completo** (este brief).
- **Fase 2 — Apuntes (opcional):** las notas y subrayados de uno o varios PDF se exportan a Markdown en una carpeta (compatible con Obsidian), con enlace de vuelta a la página.
- **Fase 3 — Firma con certificado (opcional):** firma digital PAdES con certificado (FNMT, DNIe) y validación de firmas. Necesitará una pieza nativa por plataforma; la web probablemente quede fuera.
- **Después:** OCR.
- **Fuera del alcance:** el móvil (Android e iOS).

## 3. No-objetivos de la fase 1
- Editar el texto o las imágenes del PDF.
- Crear PDF desde otros formatos o convertir a otros formatos.
- OCR.
- Firma con certificado (fase 3).
- Nube, sincronización, cuentas, colaboración.
- Reformatear o reflujar el texto (eso era Códex).

## 4. Funcionalidades de la fase 1

### Lectura
- **F-01 Abrir:** diálogo, arrastrar y soltar, «Abrir con» y asociación con `.pdf` en escritorio. PDF protegidos con contraseña: la pide.
- **F-02 Ver:** desplazamiento continuo con páginas virtualizadas, zum (ajustar al ancho, a la página, porcentaje, Ctrl+rueda, pellizco), girar la vista, ir a página.
- **F-03 Navegar:** panel lateral plegable con miniaturas e índice (marcadores del PDF); enlaces internos y externos (los externos piden confirmación).
- **F-04 Buscar:** en el documento, con resaltado y anterior/siguiente.
- **F-05 Seleccionar y copiar texto.**
- **F-06 Pestañas:** varios PDF abiertos a la vez.
- **F-07 Recientes y posición:** lista de recientes; cada documento se reabre donde se dejó.
- **F-08 Modo noche:** tema oscuro de la interfaz y, aparte, invertir los colores de las páginas.

### Anotar y guardar
- **F-09 Subrayar:** resaltado, subrayado y tachado, con pocos colores fijos.
- **F-10 Notas:** nota adjunta a un subrayado o suelta en la página; editar y borrar.
- **F-11 Guardar:** guardar (incremental) y guardar como. Aviso de cambios sin guardar al cerrar.

### Formularios y firma
- **F-12 Rellenar formularios** (AcroForm): texto, casillas, opciones, listas.
- **F-13 Firma visual:** dibujar la firma o cargar una imagen, guardarla para reutilizarla y estamparla en la página. Al guardar, la firma se incrusta en la página (aplanada) para que no se pueda mover.

### Páginas
- **F-14 Organizar páginas:** reordenar, girar, borrar, insertar páginas de otro PDF, extraer una selección a un PDF nuevo. Desde las miniaturas.

### Sistema
- **F-15 Imprimir.**
- **F-16 Idiomas:** español e inglés desde el primer día.
- **F-17 Accesibilidad:** teclado completo, contraste WCAG AA, lector de pantalla en la interfaz, reducción de movimiento.

## 5. Interfaz
- **Barra superior fina:** pestañas a la izquierda; a la derecha, buscar, zum y un menú. Nada más fijo.
- **Panel lateral izquierdo plegado por defecto:** miniaturas / índice / anotaciones.
- **Herramientas contextuales:** al seleccionar texto aparece una pastilla flotante (resaltar, subrayar, nota, copiar). Firma, formularios y organizar páginas se abren como modos con su barra propia y un «Hecho» para salir.
- **Pantalla vacía:** una zona para soltar el PDF y la lista de recientes.
- La propuesta visual se revisa en una maqueta antes de la spec de F-02.

## 6. Hitos
Cada hito termina con un recorrido de extremo a extremo automatizado sobre la app que corre.
1. **H0 — Viabilidad y esqueleto:** motor en un Worker, abrir, pintar y desplazarse por un PDF grande; build web y de escritorio; CI que compila para Windows, Mac y Linux. Decide si ADR-002 se confirma.
2. **H1 — Lectura:** F-01 a F-08.
3. **H2 — Anotar y guardar:** F-09 a F-11. Criterio clave: lo guardado se ve en Edge y en Adobe.
4. **H3 — Formularios y firma visual:** F-12 y F-13.
5. **H5 — Distribución (v1.0):** imprimir (F-15), idiomas (F-16) y accesibilidad (F-17) completos; instaladores sin firma (Windows y Linux; en macOS, .dmg con firma ad hoc, sin firma de Apple); la web en GitHub Pages; cifras de rendimiento y memoria (constitución §5 y RNF-03) medidas sobre la build de release.
6. **H4 — Organizar páginas:** F-14, después de la v1.0.

## 7. Requisitos no funcionales
- **RNF-01 Plataformas:** Windows 10/11 x64, macOS (Apple Silicon e Intel), Linux x64 (AppImage y .deb), web en Chromium, Firefox y Safari recientes.
- **RNF-02 Rendimiento:** constitución §5.
- **RNF-03:** con un PDF de 1.000 páginas abierto, la app usa < 400 MB (Private Bytes de todo el árbol de procesos, medidos con la GPU integrada; con una GPU dedicada, Windows suma memoria de la tarjeta y la cifra no es comparable) en reposo, medidos 60 s después de la última interacción. Se admiten picos de la caché del motor web durante el uso, siempre que estén acotados (< 700 MB) y no crezcan con el tamaño del documento ni con recorridos repetidos.
- **RNF-04 Privacidad y offline:** constitución §1 y §2; la CSP no permite ningún origen remoto.
- **RNF-05 Robustez:** un PDF corrupto o malicioso no tumba la app: falla la pestaña con un mensaje, el resto sigue.
- **RNF-06 Licencia y reproducibilidad:** MIT, versiones fijadas, SHA-256 publicados de cada artefacto.

## 8. Riesgos conocidos
- **Imprimir:** desde la WebView no hay impresión nativa de PDF; habrá que rasterizar o pasar el fichero al sistema. Se decide en la spec de F-15.
- **Rendimiento en Linux:** WebKitGTK es el más lento de los tres motores web. Se prueba a mano con WSLg y en CI.
- **Instaladores sin firmar:** en Windows y en macOS los instaladores van sin firma de código (en macOS, el .dmg lleva firma ad hoc, no la de Apple: no hay cuenta de Apple Developer, 99 $/año). Windows muestra el aviso de SmartScreen, y Gatekeeper bloquea en macOS la app descargada hasta que se desbloquea a mano. Limitación declarada.
- **EmbedPDF es joven:** mitigado en ADR-002 (solo se usa el motor, detrás de una capa propia).
