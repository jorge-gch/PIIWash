import type { Confidence, TokenLocale } from '../types/piiwash';

export type Locale = TokenLocale;

export function detectInitialLocale(): Locale {
  if (typeof navigator === 'undefined') {
    return 'es';
  }
  const primary = navigator.language || '';
  return /^en\b/i.test(primary) ? 'en' : 'es';
}

export interface Messages {
  docTitle: string;
  initEngineErrorPrefix: string;
  topBar: {
    engineReady: (version: string) => string;
    engineLoading: string;
    navAria: string;
    tabAnonymize: string;
    tabRehydrate: string;
    offlineBadge: string;
    installApp: string;
    updateVersion: string;
    processing: string;
    sessionCount: (count: number) => string;
    noActiveSession: string;
    clearSession: string;
    languageSwitcherAria: string;
  };
  anonymize: {
    demoText: string;
    demoPersonTerm: string;
    formatGroupAria: string;
    formatPlain: string;
    formatCsv: string;
    formatJson: string;
    formatLog: string;
    modeGroupAria: string;
    modeReversible: string;
    modeIrreversible: string;
    irreversibleStyleAria: string;
    styleCategory: string;
    styleRedacted: string;
    loadLocalFile: string;
    loadDemo: string;
    irreversibleBannerTitle: string;
    irreversibleBannerBody: string;
    inputSectionAria: string;
    inputHeading: string;
    inputHint: string;
    editTextTab: string;
    reviewTab: (approved: number, total: number) => string;
    inputTextareaAria: string;
    inputPlaceholder: string;
    analyzeAndReview: string;
    redactSelected: (count: number) => string;
    pseudonymizeSelected: (count: number) => string;
    applyIrreversible: string;
    pseudonymizeText: string;
    redactFormat: (fmt: string) => string;
    pseudonymizeFormat: (fmt: string) => string;
    clearInput: string;
    errReadFile: string;
    errEmptyAnalyze: string;
    errAnalyzeFailed: string;
    errEmptyTransform: string;
    errTransformFailed: string;
    errClipboard: string;
    quickTermLabel: string;
    quickTermPlaceholder: string;
    quickTermAdd: string;
    detectionsHeading: (approved: number, total: number) => string;
    selectAll: string;
    deselectAll: string;
    noDetectionsFound: string;
    confidenceLabel: (confidence: Confidence) => string;
    outputSectionAria: string;
    outputHeading: string;
    outputHint: string;
    copyResult: string;
    resultCopied: string;
    downloadFile: string;
    outputPreAria: string;
    outputEmptyPlaceholder: string;
    warningsHeading: string;
    statsHeading: string;
    statsReplacements: string;
    statsUnique: string;
    statsReversibleState: string;
    statsSessionActive: (count: number) => string;
    statsNoSession: string;
    statsGoToRehydrateHint: string;
    statsGoToRehydrateBtn: string;
    statsEmpty: string;
    privacyNoteTitle: string;
    privacyNoteBody: string;
    defaultDownloadBase: string;
  };
  preview: {
    empty: string;
    ariaLabel: string;
    titleExcluded: (category: string) => string;
    titleIncluded: (category: string) => string;
  };
  settings: {
    sectionAria: string;
    summary: (active: number, total: number, customCount: number) => string;
    hide: string;
    configure: string;
    builtinHeading: string;
    detectors: {
      email: { label: string; hint: string };
      phone: { label: string; hint: string };
      document_id: { label: string; hint: string };
      credit_card: { label: string; hint: string };
      ip_address: { label: string; hint: string };
    };
    customRegexHeading: string;
    regexLabelPlaceholder: string;
    regexLabelAria: string;
    regexPatternPlaceholder: string;
    regexPatternAria: string;
    addRuleBtn: string;
    regexValidationError: string;
    activeRulesHeading: string;
    termPrefix: (term: string) => string;
    regexPrefix: (name: string) => string;
    removeRuleAria: (name: string) => string;
    formatOptionsHeading: (fmt: string) => string;
    csvDelimiterLabel: string;
    csvAuto: string;
    csvComma: string;
    csvSemicolon: string;
    csvTab: string;
    csvPipe: string;
    csvHasHeaders: string;
    jsonPretty: string;
    rulePackHeading: string;
    rulePackHint: string;
    importPackBtn: string;
    exportPackBtn: string;
    loadSamplePackBtn: string;
    packLoadedStatus: (name: string, ruleCount: number) => string;
    packExportedStatus: string;
    packErrorPrefix: string;
    defaultExportPackName: string;
    defaultExportPackDesc: string;
  };
  ner: {
    sectionAria: string;
    toggleLabel: string;
    loadingStatus: string;
    readyStatus: (label: string, vocabSize: string, inferenceMs: number | null) => string;
    idleHint: string;
    unloadBtn: string;
    plainOnlyHintPrefix: string;
    plainOnlyHintStrong: string;
    plainOnlyHintSuffix: string;
    reloadSelfBtn: string;
    loadSelfBtn: string;
    selectFilesBtn: string;
    catPerson: string;
    catOrg: string;
    catLoc: string;
    thresholdLabel: (percent: number) => string;
    thresholdAria: string;
    disclaimerBeforeCode1: string;
    disclaimerBetweenCodes: string;
    disclaimerAfterCode2: string;
    offlineCacheCount: (count: number) => string;
    clearOfflineCacheBtn: string;
  };
  rehydrate: {
    vaultSectionAria: string;
    exportHeading: string;
    exportHint: string;
    passphrasePlaceholder: string;
    passphraseAria: string;
    confirmPlaceholder: string;
    confirmAria: string;
    encryptAndDownload: string;
    errNoExportPass: string;
    errPassMismatch: string;
    exportSuccess: string;
    errExportFailed: string;
    importHeading: string;
    importHint: string;
    selectEncBtn: string;
    importPassPlaceholder: string;
    importPassAria: string;
    decryptSessionBtn: string;
    errNoImportFile: string;
    errNoImportPass: string;
    importSuccess: (count: number) => string;
    errImportFailed: string;
    inputSectionAria: string;
    inputHeading: string;
    inputHint: string;
    inputAria: string;
    inputPlaceholder: string;
    rehydrateBtn: string;
    noSessionHint: string;
    errEmptyInput: string;
    errRehydrateFailed: string;
    outputSectionAria: string;
    outputHeading: string;
    outputHint: string;
    copyRestored: string;
    textCopied: string;
    downloadText: string;
    outputAria: string;
    outputPlaceholder: string;
    restoredCount: (count: number) => string;
    unknownTokensLabel: string;
    unusedTokensLabel: string;
    downloadFilename: string;
    errClipboard: string;
  };
}

export const TRANSLATIONS: Record<Locale, Messages> = {
  es: {
    docTitle: 'PIIWash — Anonimización local de datos',
    initEngineErrorPrefix: 'Error al iniciar el motor local:',
    topBar: {
      engineReady: (v) => `Motor local WebAssembly v${v} (sin servidor)`,
      engineLoading: 'Cargando motor local WebAssembly...',
      navAria: 'Vistas principales',
      tabAnonymize: 'Anonimizar',
      tabRehydrate: 'Rehidratar',
      offlineBadge: 'Modo sin conexión activo',
      installApp: 'Instalar app',
      updateVersion: 'Actualizar versión',
      processing: 'Procesando localmente...',
      sessionCount: (n) => `Sesión en memoria: ${n} ${n === 1 ? 'entidad' : 'entidades'}`,
      noActiveSession: 'Sin sesión activa en memoria',
      clearSession: 'Limpiar sesión',
      languageSwitcherAria: 'Idioma de interfaz y tokens',
    },
    anonymize: {
      demoText:
        'El cliente Juan Pérez tiene la cédula 1098765432 y su correo es juan.perez@example.com.\n' +
        'Teléfono registrado: +57 300 000 0199. Tarjeta de prueba: 4111-1111-1111-1111.\n' +
        'Acceso desde IP 192.0.2.42 (respaldo 2001:db8::42). Copia enviada a juan.perez@example.com.',
      demoPersonTerm: 'Juan Pérez',
      formatGroupAria: 'Formato de entrada',
      formatPlain: 'Texto plano',
      formatCsv: 'CSV',
      formatJson: 'JSON',
      formatLog: 'Logs',
      modeGroupAria: 'Modo de privacidad',
      modeReversible: 'Seudonimización reversible',
      modeIrreversible: 'Redacción irreversible',
      irreversibleStyleAria: 'Estilo de redacción irreversible',
      styleCategory: 'Por categoría ([CORREO])',
      styleRedacted: 'Uniforme ([REDACTADO])',
      loadLocalFile: 'Cargar archivo local',
      loadDemo: 'Cargar ejemplo sintético',
      irreversibleBannerTitle: 'Modo irreversible activo:',
      irreversibleBannerBody:
        'no se generará ni conservará ningún mapa de sesión. Los valores originales no podrán recuperarse desde PIIWash.',
      inputSectionAria: 'Documento de entrada y revisión',
      inputHeading: 'Documento original',
      inputHint:
        'Todo se procesa en tu navegador. Arrastra un archivo o pega tu contenido aquí.',
      editTextTab: 'Editar texto',
      reviewTab: (a, t) => `Revisar (${a}/${t})`,
      inputTextareaAria: 'Contenido original a anonimizar',
      inputPlaceholder:
        'Pega aquí texto, CSV, JSON o logs... Los datos nunca salen de este equipo.',
      analyzeAndReview: 'Analizar y revisar',
      redactSelected: (n) => `Redactar ${n} seleccionadas`,
      pseudonymizeSelected: (n) => `Seudonimizar ${n} seleccionadas`,
      applyIrreversible: 'Aplicar redacción irreversible',
      pseudonymizeText: 'Seudonimizar texto',
      redactFormat: (fmt) => `Redactar ${fmt}`,
      pseudonymizeFormat: (fmt) => `Seudonimizar ${fmt}`,
      clearInput: 'Vaciar entrada',
      errReadFile: 'No se pudo leer el archivo seleccionado en tu equipo.',
      errEmptyAnalyze: 'Introduce o carga contenido antes de analizar.',
      errAnalyzeFailed: 'Error al analizar el texto.',
      errEmptyTransform: 'Introduce o carga contenido antes de transformar.',
      errTransformFailed: 'No se pudo procesar el documento.',
      errClipboard:
        'El navegador bloqueó el acceso al portapapeles. Puedes copiar manualmente.',
      quickTermLabel: 'Añadir nombre o término exacto:',
      quickTermPlaceholder: 'Ej. Juan Pérez o Proyecto Orion',
      quickTermAdd: 'Añadir término',
      detectionsHeading: (a, t) => `Detecciones encontradas (${a} activas de ${t})`,
      selectAll: 'Marcar todas',
      deselectAll: 'Desmarcar todas',
      noDetectionsFound:
        'No se detectaron patrones automáticos. Recuerda revisar manualmente nombres propios o datos de contexto antes de compartir.',
      confidenceLabel: (c) =>
        `Confianza: ${c === 'high' ? 'Alta' : c === 'medium' ? 'Media' : 'Baja'}`,
      outputSectionAria: 'Resultado protegido y estadísticas',
      outputHeading: 'Resultado protegido',
      outputHint: 'Revisa este contenido antes de pegarlo en una herramienta de IA externa.',
      copyResult: 'Copiar resultado',
      resultCopied: 'Resultado copiado',
      downloadFile: 'Descargar archivo',
      outputPreAria: 'Texto anonimizado',
      outputEmptyPlaceholder:
        'El resultado aparecerá aquí tras ejecutar la seudonimización o redacción.',
      warningsHeading: 'Advertencias estructurales:',
      statsHeading: 'Estadísticas de detección',
      statsReplacements: 'Reemplazos aplicados',
      statsUnique: 'Entidades únicas',
      statsReversibleState: 'Estado reversible',
      statsSessionActive: (n) => `Mapa en memoria (${n})`,
      statsNoSession: 'Sin mapa (irreversible)',
      statsGoToRehydrateHint:
        'Cuando recibas respuesta del LLM, restaura los valores originales en la pestaña de rehidratación.',
      statsGoToRehydrateBtn: 'Ir a Rehidratar',
      statsEmpty: 'Aún no se ha procesado ningún documento en esta vista.',
      privacyNoteTitle: 'Nota de privacidad:',
      privacyNoteBody:
        'la detección automática basada en patrones reduce la exposición de datos, pero no garantiza anonimización absoluta (pueden quedar nombres propios no declarados o cuasi-identificadores contextuales). Revisa siempre el resultado antes de compartirlo.',
      defaultDownloadBase: 'documento',
    },
    preview: {
      empty: 'Escribe o carga un documento para inspeccionar las detecciones antes de redactar.',
      ariaLabel: 'Vista previa interactiva de detecciones',
      titleExcluded: (cat) => `${cat} excluido (clic para volver a incluir)`,
      titleIncluded: (cat) => `${cat} detectado (clic para excluir como falso positivo)`,
    },
    settings: {
      sectionAria: 'Configuración de detectores y formato',
      summary: (active, total, customCount) =>
        `Configuración de detectores (${active} de ${total} integrados${
          customCount > 0
            ? `, ${customCount} ${customCount === 1 ? 'regla propia' : 'reglas propias'}`
            : ''
        })`,
      hide: 'Ocultar',
      configure: 'Configurar',
      builtinHeading: 'Detectores integrados',
      detectors: {
        email: {
          label: 'Correos electrónicos',
          hint: 'Direcciones estándar y logs clave=valor',
        },
        phone: {
          label: 'Teléfonos',
          hint: 'Internacionales E.164 y locales formateados',
        },
        document_id: {
          label: 'Documentos de identidad',
          hint: 'Cédula, CC, DNI/NIE, SSN, RUT, CURP por contexto o formato',
        },
        credit_card: {
          label: 'Tarjetas bancarias',
          hint: 'Validadas con algoritmo de Luhn y prefijos de red',
        },
        ip_address: {
          label: 'Direcciones IP',
          hint: 'IPv4 e IPv6 válidas',
        },
      },
      customRegexHeading:
        'Regla personalizada con expresión regular (Rust lineal, inmune a ReDoS)',
      regexLabelPlaceholder: 'Etiqueta (ej. TICKET)',
      regexLabelAria: 'Etiqueta de regla personalizada',
      regexPatternPlaceholder: 'Patrón (ej. CASE-\\d{6})',
      regexPatternAria: 'Patrón regex personalizado',
      addRuleBtn: 'Añadir regla',
      regexValidationError: 'Indica una etiqueta y un patrón de expresión regular.',
      activeRulesHeading: 'Reglas y términos activos',
      termPrefix: (term) => `Término: "${term}"`,
      regexPrefix: (name) => `Regex ${name}`,
      removeRuleAria: (name) => `Eliminar regla ${name}`,
      formatOptionsHeading: (fmt) => `Opciones del formato ${fmt}`,
      csvDelimiterLabel: 'Delimitador:',
      csvAuto: 'Automático',
      csvComma: 'Coma (,)',
      csvSemicolon: 'Punto y coma (;)',
      csvTab: 'Tabulador (TSV)',
      csvPipe: 'Barra vertical (|)',
      csvHasHeaders: 'Primera fila es encabezado (sin redactar)',
      jsonPretty: 'Formatear salida con sangría legible',
      rulePackHeading: 'Paquetes de reglas de equipo (.piiwash-rules.json)',
      rulePackHint:
        'Comparte configuraciones y reglas validadas entre CLI, Web App y Extensión sin almacenar nada en el navegador.',
      importPackBtn: 'Importar paquete',
      exportPackBtn: 'Exportar paquete',
      loadSamplePackBtn: 'Cargar preset de ejemplo',
      packLoadedStatus: (name, count) =>
        `Paquete aplicado: ${name} (${count} ${count === 1 ? 'regla propia' : 'reglas propias'}).`,
      packExportedStatus: 'Paquete .piiwash-rules.json exportado localmente.',
      packErrorPrefix: 'No se pudo procesar el paquete de reglas:',
      defaultExportPackName: 'Paquete de Equipo PIIWash',
      defaultExportPackDesc: 'Exportado localmente desde PIIWash Web App',
    },
    ner: {
      sectionAria: 'Detección neuronal local NER con ONNX Runtime Web',
      toggleLabel: 'Detección neuronal local (NER ONNX)',
      loadingStatus: 'Cargando modelo ONNX en Web Worker...',
      readyStatus: (label, vocabSize, ms) =>
        `Modelo activo: ${label} (${vocabSize} tokens)${
          ms !== null ? `, última inferencia ${ms} ms` : ''
        }`,
      idleHint:
        'Opcional: detecta nombres propios, organizaciones y ubicaciones en texto libre sin salir del navegador.',
      unloadBtn: 'Liberar modelo de memoria',
      plainOnlyHintPrefix: 'El modelo NER neuronal analiza prosa en ',
      plainOnlyHintStrong: 'Texto plano',
      plainOnlyHintSuffix:
        ' (donde existe contexto gramatical). En CSV, JSON y Logs se utiliza el motor determinista Rust.',
      reloadSelfBtn: 'Recargar desde /models/ner',
      loadSelfBtn: 'Cargar modelo local (/models/ner)',
      selectFilesBtn: 'Seleccionar archivos locales (.onnx + vocab + config)',
      catPerson: 'Personas',
      catOrg: 'Organizaciones',
      catLoc: 'Ubicaciones',
      thresholdLabel: (pct) => `Umbral: ${pct}%`,
      thresholdAria: 'Umbral mínimo de confianza NER',
      disclaimerBeforeCode1: 'Todo se ejecuta localmente mediante ',
      disclaimerBetweenCodes: ' con binarios WASM en ',
      disclaimerAfterCode2:
        ' (sin CDN). Los modelos NER son probabilísticos: pueden omitir nombres poco frecuentes o marcar marcas/ciudades comunes; revisa siempre las detecciones antes de redactar.',
      offlineCacheCount: (n) =>
        `Caché offline de modelos: ${n} ${n === 1 ? 'archivo' : 'archivos'}`,
      clearOfflineCacheBtn: 'Borrar caché offline',
    },
    rehydrate: {
      vaultSectionAria: 'Gestión del mapa reversible cifrado',
      exportHeading: 'Exportar mapa cifrado (.piiwash.enc)',
      exportHint:
        'Cifra el mapa activo con Argon2id y XChaCha20-Poly1305. Compatible con la CLI.',
      passphrasePlaceholder: 'Contraseña',
      passphraseAria: 'Contraseña para cifrar mapa',
      confirmPlaceholder: 'Confirmar contraseña',
      confirmAria: 'Confirmar contraseña para cifrar mapa',
      encryptAndDownload: 'Cifrar y descargar',
      errNoExportPass: 'Define una contraseña para cifrar el mapa de sesión.',
      errPassMismatch: 'Las contraseñas no coinciden.',
      exportSuccess: 'Mapa cifrado con Argon2id + XChaCha20-Poly1305 descargado localmente.',
      errExportFailed: 'No se pudo cifrar el mapa.',
      importHeading: 'Importar mapa cifrado (.piiwash.enc)',
      importHint:
        'Restaura una sesión previa creada en el navegador o con `piiwash wash --map-out`.',
      selectEncBtn: 'Seleccionar .piiwash.enc',
      importPassPlaceholder: 'Contraseña del mapa',
      importPassAria: 'Contraseña para descifrar mapa',
      decryptSessionBtn: 'Descifrar sesión',
      errNoImportFile: 'Selecciona primero un archivo .piiwash.enc local.',
      errNoImportPass: 'Introduce la contraseña con la que se cifró el mapa.',
      importSuccess: (n) =>
        `Sesión cargada en memoria WASM (${n} entidades listas para rehidratar).`,
      errImportFailed: 'Contraseña incorrecta o archivo alterado.',
      inputSectionAria: 'Respuesta con tokens',
      inputHeading: 'Respuesta del LLM con tokens',
      inputHint:
        'Pega aquí la respuesta que contiene identificadores como `[PERSONA_1]` o `[CORREO_1]`.',
      inputAria: 'Texto con tokens para rehidratar',
      inputPlaceholder:
        'Ejemplo: Contactar a [PERSONA_1] al correo [CORREO_1] sobre la cédula [DOCUMENTO_1].',
      rehydrateBtn: 'Rehidratar respuesta',
      noSessionHint:
        'Primero anonimiza en modo reversible o importa un archivo `.piiwash.enc`.',
      errEmptyInput:
        'Pega la respuesta que contiene tokens (ej. [CORREO_1]) para rehidratar.',
      errRehydrateFailed: 'No se pudo rehidratar el contenido.',
      outputSectionAria: 'Texto restaurado',
      outputHeading: 'Texto restaurado',
      outputHint:
        'Rehidratación en una sola pasada para evitar sustituciones encadenadas.',
      copyRestored: 'Copiar texto restaurado',
      textCopied: 'Texto copiado',
      downloadText: 'Descargar texto',
      outputAria: 'Resultado rehidratado',
      outputPlaceholder: 'El contenido con los valores originales restaurados aparecerá aquí.',
      restoredCount: (n) => `Tokens restaurados: ${n}`,
      unknownTokensLabel: 'Tokens desconocidos (dejados intactos):',
      unusedTokensLabel: 'Tokens de la sesión no presentes en la respuesta:',
      downloadFilename: 'rehidratado.txt',
      errClipboard:
        'El navegador bloqueó el portapapeles. Puedes copiar el texto manualmente.',
    },
  },
  en: {
    docTitle: 'PIIWash — Local Data Anonymization',
    initEngineErrorPrefix: 'Failed to initialize local engine:',
    topBar: {
      engineReady: (v) => `Local WebAssembly engine v${v} (zero-server)`,
      engineLoading: 'Loading local WebAssembly engine...',
      navAria: 'Primary views',
      tabAnonymize: 'Anonymize',
      tabRehydrate: 'Rehydrate',
      offlineBadge: 'Offline mode active',
      installApp: 'Install app',
      updateVersion: 'Update version',
      processing: 'Processing locally...',
      sessionCount: (n) => `In-memory session: ${n} ${n === 1 ? 'entity' : 'entities'}`,
      noActiveSession: 'No active in-memory session',
      clearSession: 'Clear session',
      languageSwitcherAria: 'Interface and token language',
    },
    anonymize: {
      demoText:
        'Customer Jane Doe (SSN 123-45-6789) can be reached at jane.doe@example.com.\n' +
        'Phone on file: +1-555-010-0199. Test card: 4111-1111-1111-1111.\n' +
        'Login from IP 192.0.2.42 (backup 2001:db8::42). Copy sent to jane.doe@example.com.',
      demoPersonTerm: 'Jane Doe',
      formatGroupAria: 'Input format',
      formatPlain: 'Plain text',
      formatCsv: 'CSV',
      formatJson: 'JSON',
      formatLog: 'Logs',
      modeGroupAria: 'Privacy mode',
      modeReversible: 'Reversible pseudonymization',
      modeIrreversible: 'Irreversible redaction',
      irreversibleStyleAria: 'Irreversible redaction style',
      styleCategory: 'By category ([EMAIL])',
      styleRedacted: 'Uniform ([REDACTED])',
      loadLocalFile: 'Load local file',
      loadDemo: 'Load synthetic sample',
      irreversibleBannerTitle: 'Irreversible mode active:',
      irreversibleBannerBody:
        'no session map will be created or stored. Original values cannot be recovered from PIIWash.',
      inputSectionAria: 'Source document and review',
      inputHeading: 'Source document',
      inputHint:
        'Everything runs in your browser. Drop a local file or paste your content here.',
      editTextTab: 'Edit text',
      reviewTab: (a, t) => `Review (${a}/${t})`,
      inputTextareaAria: 'Original content to anonymize',
      inputPlaceholder:
        'Paste text, CSV, JSON, or logs here... Your data never leaves this device.',
      analyzeAndReview: 'Analyze and review',
      redactSelected: (n) => `Redact ${n} selected`,
      pseudonymizeSelected: (n) => `Pseudonymize ${n} selected`,
      applyIrreversible: 'Apply irreversible redaction',
      pseudonymizeText: 'Pseudonymize text',
      redactFormat: (fmt) => `Redact ${fmt}`,
      pseudonymizeFormat: (fmt) => `Pseudonymize ${fmt}`,
      clearInput: 'Clear input',
      errReadFile: 'Could not read the selected file on your device.',
      errEmptyAnalyze: 'Enter or load content before analyzing.',
      errAnalyzeFailed: 'Failed to analyze text.',
      errEmptyTransform: 'Enter or load content before transforming.',
      errTransformFailed: 'Could not process the document.',
      errClipboard: 'Browser blocked clipboard access. You can copy the output manually.',
      quickTermLabel: 'Add exact name or term:',
      quickTermPlaceholder: 'e.g. Jane Doe or Project Orion',
      quickTermAdd: 'Add term',
      detectionsHeading: (a, t) => `Detections found (${a} active of ${t})`,
      selectAll: 'Select all',
      deselectAll: 'Deselect all',
      noDetectionsFound:
        'No automatic patterns detected. Always review free-form names or contextual details manually before sharing.',
      confidenceLabel: (c) =>
        `Confidence: ${c === 'high' ? 'High' : c === 'medium' ? 'Medium' : 'Low'}`,
      outputSectionAria: 'Protected output and statistics',
      outputHeading: 'Protected output',
      outputHint: 'Review this output before pasting it into an external AI tool.',
      copyResult: 'Copy result',
      resultCopied: 'Result copied',
      downloadFile: 'Download file',
      outputPreAria: 'Anonymized text',
      outputEmptyPlaceholder:
        'Output will appear here after running pseudonymization or redaction.',
      warningsHeading: 'Structural warnings:',
      statsHeading: 'Detection statistics',
      statsReplacements: 'Replacements applied',
      statsUnique: 'Unique entities',
      statsReversibleState: 'Reversible state',
      statsSessionActive: (n) => `In-memory map (${n})`,
      statsNoSession: 'No map (irreversible)',
      statsGoToRehydrateHint:
        'Once you get the LLM response back, restore original values in the Rehydrate tab.',
      statsGoToRehydrateBtn: 'Go to Rehydrate',
      statsEmpty: 'No document has been processed yet.',
      privacyNoteTitle: 'Privacy note:',
      privacyNoteBody:
        'pattern-based detection reduces exposure but does not guarantee complete anonymization (unlisted names or contextual quasi-identifiers may remain). Always review output before sharing.',
      defaultDownloadBase: 'document',
    },
    preview: {
      empty: 'Type or load a document to inspect detections before redacting.',
      ariaLabel: 'Interactive detections preview',
      titleExcluded: (cat) => `${cat} excluded (click to include again)`,
      titleIncluded: (cat) => `${cat} detected (click to exclude as false positive)`,
    },
    settings: {
      sectionAria: 'Detector and format settings',
      summary: (active, total, customCount) =>
        `Detector settings (${active} of ${total} built-in${
          customCount > 0
            ? `, ${customCount} ${customCount === 1 ? 'custom rule' : 'custom rules'}`
            : ''
        })`,
      hide: 'Hide',
      configure: 'Configure',
      builtinHeading: 'Built-in detectors',
      detectors: {
        email: {
          label: 'Email addresses',
          hint: 'Standard addresses and key=value logs',
        },
        phone: {
          label: 'Phone numbers',
          hint: 'International E.164 and formatted local numbers',
        },
        document_id: {
          label: 'Identity documents',
          hint: 'SSN, DNI/NIE, RUT, CURP, and context-triggered IDs',
        },
        credit_card: {
          label: 'Payment cards',
          hint: 'Luhn-validated with known card network prefixes',
        },
        ip_address: {
          label: 'IP addresses',
          hint: 'Valid IPv4 and IPv6 addresses',
        },
      },
      customRegexHeading: 'Custom regular expression rule (linear-time Rust, ReDoS-safe)',
      regexLabelPlaceholder: 'Label (e.g. TICKET)',
      regexLabelAria: 'Custom rule label',
      regexPatternPlaceholder: 'Pattern (e.g. CASE-\\d{6})',
      regexPatternAria: 'Custom regex pattern',
      addRuleBtn: 'Add rule',
      regexValidationError: 'Provide both a label and a regular expression pattern.',
      activeRulesHeading: 'Active custom rules and terms',
      termPrefix: (term) => `Term: "${term}"`,
      regexPrefix: (name) => `Regex ${name}`,
      removeRuleAria: (name) => `Remove rule ${name}`,
      formatOptionsHeading: (fmt) => `${fmt} format options`,
      csvDelimiterLabel: 'Delimiter:',
      csvAuto: 'Auto-detect',
      csvComma: 'Comma (,)',
      csvSemicolon: 'Semicolon (;)',
      csvTab: 'Tab (TSV)',
      csvPipe: 'Pipe (|)',
      csvHasHeaders: 'First row is header (keep unredacted)',
      jsonPretty: 'Format output with readable indentation',
      rulePackHeading: 'Team Rule Packs (.piiwash-rules.json)',
      rulePackHint:
        'Share validated detector policies and custom rules across CLI, Web App, and Browser Extension with zero browser storage.',
      importPackBtn: 'Import pack',
      exportPackBtn: 'Export pack',
      loadSamplePackBtn: 'Load sample preset',
      packLoadedStatus: (name, count) =>
        `Rule pack applied: ${name} (${count} custom ${count === 1 ? 'rule' : 'rules'}).`,
      packExportedStatus: 'Exported .piiwash-rules.json locally.',
      packErrorPrefix: 'Could not process rule pack:',
      defaultExportPackName: 'PIIWash Team Rule Pack',
      defaultExportPackDesc: 'Exported locally from PIIWash Web App',
    },
    ner: {
      sectionAria: 'Local neural NER detection via ONNX Runtime Web',
      toggleLabel: 'Local neural detection (ONNX NER)',
      loadingStatus: 'Loading ONNX model in Web Worker...',
      readyStatus: (label, vocabSize, ms) =>
        `Active model: ${label} (${vocabSize} tokens)${
          ms !== null ? `, last inference ${ms} ms` : ''
        }`,
      idleHint:
        'Optional: detects free-form person, organization, and location names completely inside your browser.',
      unloadBtn: 'Unload model from memory',
      plainOnlyHintPrefix: 'Neural NER runs on prose in ',
      plainOnlyHintStrong: 'Plain text',
      plainOnlyHintSuffix:
        ' (where sentence context exists). CSV, JSON, and Logs use the deterministic Rust engine.',
      reloadSelfBtn: 'Reload from /models/ner',
      loadSelfBtn: 'Load local model (/models/ner)',
      selectFilesBtn: 'Select local files (.onnx + vocab + config)',
      catPerson: 'People',
      catOrg: 'Organizations',
      catLoc: 'Locations',
      thresholdLabel: (pct) => `Threshold: ${pct}%`,
      thresholdAria: 'Minimum NER confidence threshold',
      disclaimerBeforeCode1: 'Runs 100% locally via ',
      disclaimerBetweenCodes: ' with local WASM binaries in ',
      disclaimerAfterCode2:
        ' (zero CDN). Neural NER models are probabilistic: they can miss uncommon names or flag common nouns; always review detections before redacting.',
      offlineCacheCount: (n) => `Offline model cache: ${n} ${n === 1 ? 'file' : 'files'}`,
      clearOfflineCacheBtn: 'Clear offline cache',
    },
    rehydrate: {
      vaultSectionAria: 'Encrypted reversible map management',
      exportHeading: 'Export encrypted map (.piiwash.enc)',
      exportHint:
        'Encrypts the active map with Argon2id and XChaCha20-Poly1305. Compatible with the CLI.',
      passphrasePlaceholder: 'Passphrase',
      passphraseAria: 'Passphrase to encrypt map',
      confirmPlaceholder: 'Confirm passphrase',
      confirmAria: 'Confirm passphrase to encrypt map',
      encryptAndDownload: 'Encrypt and download',
      errNoExportPass: 'Enter a passphrase to encrypt the session map.',
      errPassMismatch: 'Passphrases do not match.',
      exportSuccess: 'Encrypted map (Argon2id + XChaCha20-Poly1305) downloaded locally.',
      errExportFailed: 'Could not encrypt the session map.',
      importHeading: 'Import encrypted map (.piiwash.enc)',
      importHint:
        'Restores a previous session created in the browser or with `piiwash wash --map-out`.',
      selectEncBtn: 'Select .piiwash.enc',
      importPassPlaceholder: 'Map passphrase',
      importPassAria: 'Passphrase to decrypt map',
      decryptSessionBtn: 'Decrypt session',
      errNoImportFile: 'Select a local .piiwash.enc file first.',
      errNoImportPass: 'Enter the passphrase used to encrypt this map.',
      importSuccess: (n) => `Session loaded in WASM memory (${n} entities ready to rehydrate).`,
      errImportFailed: 'Wrong passphrase or tampered file.',
      inputSectionAria: 'Tokenized response',
      inputHeading: 'Tokenized LLM response',
      inputHint:
        'Paste the response containing placeholders such as `[PERSON_1]` or `[EMAIL_1]`.',
      inputAria: 'Tokenized text to rehydrate',
      inputPlaceholder:
        'Example: Contact [PERSON_1] at [EMAIL_1] regarding document [DOCUMENT_1].',
      rehydrateBtn: 'Rehydrate response',
      noSessionHint:
        'Anonymize in reversible mode first or import an encrypted `.piiwash.enc` file.',
      errEmptyInput: 'Paste text containing tokens (e.g. [EMAIL_1]) to rehydrate.',
      errRehydrateFailed: 'Could not rehydrate content.',
      outputSectionAria: 'Restored text',
      outputHeading: 'Restored text',
      outputHint: 'Single-pass rehydration prevents recursive or chained substitutions.',
      copyRestored: 'Copy restored text',
      textCopied: 'Text copied',
      downloadText: 'Download text',
      outputAria: 'Rehydrated result',
      outputPlaceholder: 'Content with original values restored will appear here.',
      restoredCount: (n) => `Restored tokens: ${n}`,
      unknownTokensLabel: 'Unknown tokens (left untouched):',
      unusedTokensLabel: 'Session tokens not present in response:',
      downloadFilename: 'rehydrated.txt',
      errClipboard: 'Browser blocked clipboard access. You can copy the text manually.',
    },
  },
};
