# Constitución de Pdefinitive

1. **Privacidad:** sin cuentas, sin login, cero telemetría. El PDF nunca sale del dispositivo, tampoco en la versión web: se abre y se procesa en el navegador.
2. **Offline:** todo funciona sin conexión. La aplicación no hace ninguna petición de red; la web es estática y no tiene servidor propio.
3. **El PDF del usuario es intocable salvo orden expresa:**
   - Nada se escribe en el fichero sin un «Guardar» explícito.
   - Guardado incremental por defecto (conserva las firmas digitales existentes). Solo organizar páginas obliga a reescribir el fichero, y se avisa antes si tiene firmas.
   - Escritura atómica: fichero temporal y renombrado; nunca un PDF a medio escribir.
   - Lo que se escribe es PDF estándar y se ve igual en Edge, Adobe, Okular o el visor del móvil.
4. **Interfaz limpia:** a primera vista, el documento y una barra fina. Las herramientas aparecen cuando se usan (contextuales) y se recogen después. Cada botón visible justifica que se usa en casi todas las sesiones; el resto va a un menú o a un atajo. Todo tiene atajo de teclado.
5. **Rápido:** arranque < 2 s; primera página de un PDF de 1.000 páginas < 1 s; desplazamiento y zum sin tirones; el motor trabaja en un Web Worker y nunca congela la interfaz. En desarrollo, un test de humo por funcionalidad con umbral holgado; la medida fina, solo antes de una release o si falla el humo.
6. **Un solo código para todas las plataformas:** núcleo en TypeScript; lo propio de cada plataforma (abrir, guardar, recientes, ajustes) vive solo en un adaptador fino. Ninguna función existe solo en una plataforma sin estar declarado en la spec.
7. **SDD ligera:**
   - Por funcionalidad: spec breve (objetivo, requisitos, criterios de aceptación), tareas, código con tests, validación.
   - **Evidencia:** un criterio cuenta solo si se ejerce sobre la aplicación que corre (build web con Playwright, o la app de escritorio), no sobre un módulo aislado.
   - **Proporcionalidad:** ningún artefacto de proceso que no cambie una decisión ni detecte un fallo. Cierre: nota breve en `changelog.md`.
   - **ADR solo para lo caro de revertir:** motor, formato de lo que se guarda, contrato del motor, licencia, dependencias nativas.
   - **Suite completa < 10 min.** Si se acerca, se recorta antes de seguir.
8. **Mantenibilidad monousuario:** una persona mantiene el código. Dependencias estándar, código simple antes que abstracciones. Licencia MIT; toda dependencia pasa el filtro de licencias de ADR-005.
