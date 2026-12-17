import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // Clerk es la autoridad de identidad; acá solo espejamos lo que necesitamos.
  users: defineTable({
    clerkId: v.string(), // identity.subject del JWT de Clerk
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    bibleVersion: v.union(v.literal("RV1909"), v.literal("RVR1960"), v.literal("NVI")),
    reminderHour: v.optional(v.number()),
    darkMode: v.optional(v.boolean()),
    aiConsentAt: v.optional(v.number()),
    aiConsentVersion: v.optional(v.string()),
    // Marca de que el usuario ya pasó por el onboarding (#124). Sin esto el
    // onboarding solo era alcanzable por el redirect post-login, que no
    // consultaba nada, y se repetía en cada inicio de sesión.
    onboardedAt: v.optional(v.number()),
    referralCode: v.string(),
    // Controles de lectura (#113). Son índices dentro de
    // READING_FONT_SCALES / READING_LINE_SPACINGS, no tamaños en px: el
    // tamaño sale siempre del token (regla dura #1).
    readingFontStep: v.optional(v.number()),
    readingSpacingStep: v.optional(v.number()),
    // "Hace un año guardaste…" en el inicio (#172). Sin valor = encendido;
    // se apaga en Ajustes. `savedMemoryDismissedWeek` es el lunes (YYYY-MM-DD,
    // hora de Honduras) de la semana en que la persona la cerró.
    savedMemoryEnabled: v.optional(v.boolean()),
    savedMemoryDismissedWeek: v.optional(v.string()),
    // Pista de primera vez del lector (#196): "Tocá un versículo para…". Vive
    // en la cuenta para que no reaparezca al cambiar de teléfono.
    readerHintSeen: v.optional(v.boolean()),
    // Quién invitó a esta persona (PRD §9b): el `referralCode` de quien
    // compartió el link. Sirve solo para medir cuántos registros y pagos vienen
    // de compartir; no da premios ni se le muestra a nadie. Vive en la fila del
    // usuario, así que el borrado de cuenta ya lo cubre.
    referredBy: v.optional(v.string()),
    referredVia: v.optional(v.union(v.literal("link"), v.literal("play"), v.literal("manual"))),
    referredAt: v.optional(v.number()),
    // Tus fechas (#204). Datos personales y opcionales: viven en la fila del
    // usuario (el borrado de cuenta ya los cubre) y no van a telemetría ni a
    // RevenueCat. `birthday` es `MM-DD` (sin año); `faithDate` es `YYYY-MM-DD`.
    // Formato y validación en convex/personalDates.ts.
    birthday: v.optional(v.string()),
    faithDate: v.optional(v.string()),
    faithDateKind: v.optional(v.union(v.literal("bautismo"), v.literal("conversion"))),
    // Normas de Amigos (1.0.3): cuándo aceptó "cero tolerancia a contenido
    // ofensivo o abuso". Sin esto no puede agregar amigos ni escribir.
    communityRulesAcceptedAt: v.optional(v.number()),
    // Lo pone el fundador a mano (panel de Convex) después de revisar un
    // reporte: la cuenta sigue leyendo, pero no escribe ni agrega amigos. No
    // vence.
    friendsSuspendedAt: v.optional(v.number()),
    // Suspensión automática por reportes de varias personas: lo mismo, pero
    // hasta esta fecha (7 días). Para hacerla permanente, el fundador pone
    // `friendsSuspendedAt`.
    friendsSuspendedUntil: v.optional(v.number()),
    // Cuándo venció la última suspensión automática. Lo escribe la tarea que
    // corre al vencer: un cambio en la fila hace que las pantallas suscritas
    // vuelvan a preguntar y muestren de nuevo el campo para escribir.
    friendsSuspensionExpiredAt: v.optional(v.number()),
    // Días de Honduras (YYYY-MM-DD) en que la cuenta abrió la app o usó la IA,
    // solo los últimos 31 (convex/activeDays.ts). Sirve para contar activos por
    // día, semana y mes; nunca dice qué hizo.
    activeDays: v.optional(v.array(v.string())),
    // Último día en que llegó al límite gratis (conversión del freemium).
    lastLimitHitDay: v.optional(v.string()),
  })
    .index("by_clerk_id", ["clerkId"])
    .index("by_email", ["email"])
    .index("by_referral_code", ["referralCode"]),

  // ── RAG (#5) ────────────────────────────────────────────
  verses: defineTable({
    book: v.string(),
    chapter: v.number(),
    verse: v.number(),
    version: v.string(),
    text: v.string(),
    embedding: v.array(v.float64()), // text-embedding-3-small reducido a 1024 dims
  })
    .index("by_ref", ["version", "book", "chapter", "verse"])
    // Búsqueda de texto del buscador (#112). Full-text, no semántica: es
    // instantánea y no cuesta un embedding por consulta. El índice vectorial
    // de abajo sigue siendo el del RAG y no se toca.
    .searchIndex("by_text", {
      searchField: "text",
      filterFields: ["version", "book"],
    })
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 1024,
      filterFields: ["version", "book"],
    }),

  // Biblia sin conexión (#160): un archivo JSON por libro en el storage de
  // Convex, armado una vez desde `verses` con `offlineBible:buildPackages`.
  // El teléfono baja estos archivos en vez de leer `verses` (cada fila arrastra
  // ~8 KB de embedding). No es dato de nadie: no entra en el borrado de cuenta.
  bibleOfflinePackages: defineTable({
    version: v.string(),
    book: v.string(),
    storageId: v.id("_storage"),
    bytes: v.number(),
    verses: v.number(),
    builtAt: v.number(),
  }).index("by_version_book", ["version", "book"]),

  // Comentarios evangélicos de referencia (#6) — granularidad de capítulo,
  // no de versículo (así se publican). Segunda fuente de recuperación que
  // enriquece la respuesta de rag.answer; nunca reemplaza la cita bíblica.
  commentaries: defineTable({
    source: v.string(), // "Matthew Henry", etc.
    book: v.string(),
    chapter: v.number(),
    text: v.string(),
    embedding: v.array(v.float64()),
  })
    .index("by_ref", ["source", "book", "chapter"])
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 1024,
      filterFields: ["source", "book"],
    }),

  // Contenido editorial curado. La fecha usa el calendario de Honduras
  // (YYYY-MM-DD), no la zona horaria del dispositivo.
  dailyDevotionals: defineTable({
    date: v.string(),
    catalogId: v.string(),
    // Opcionales solo para que las filas del ciclo de cuatro semanas anterior
    // sigan validando; `ensureWindow` las reemplaza y las queries no las sirven.
    openingPrayer: v.optional(v.string()),
    intro: v.optional(v.string()),
    verseRef: v.string(),
    reflection: v.string(),
    closingPrayer: v.optional(v.string()),
    imageUrl: v.string(),
    imageAlt: v.string(),
    imageAttributionUrl: v.string(),
  }).index("by_date", ["date"]),

  // Temporadas (#199): un paquete por época (paleta, imagen, destacados) que
  // se carga con `seasons:upsert` sin publicar un build. La validación vive en
  // convex/seasons.ts; `seasons.current` resuelve cuál está activa.
  seasons: defineTable({
    slug: v.string(),
    // Nombre visible ("Mes de gratitud"). Copy en español de Honduras.
    name: v.string(),
    // YYYY-MM-DD inclusivas, calendario de Honduras (igual que el devocional).
    startDate: v.string(),
    endDate: v.string(),
    // Apagada = cargada pero invisible: deja lista la próxima temporada sin
    // que la app la muestre.
    enabled: v.boolean(),
    // Desempate cuando dos temporadas se pisan (Semana Santa dentro de un mes
    // temático). Mayor gana; sin valor cuenta como 0.
    priority: v.optional(v.number()),
    // Llave de una paleta de design/tokens.json (pendiente de #190). Nunca un
    // hex: el servidor elige cuál, el tono lo decide el tema del cliente.
    paletteKey: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    imageAlt: v.optional(v.string()),
    imageAttributionUrl: v.optional(v.string()),
    // Ciclo de devocionales de la temporada. Todavía no existe ninguno.
    devotionalCycleId: v.optional(v.string()),
    // Recorrido destacado en Leer (id de readingPlanCatalog).
    readingPlanId: v.optional(v.string()),
    // Personaje del mes en Voces (slug de voicesCatalog: solo humanos).
    characterSlug: v.optional(v.string()),
    // Historia destacada (catálogo ilustrado o de texto).
    storyId: v.optional(v.string()),
    // Preguntas de ejemplo en Preguntar.
    sampleQuestions: v.optional(v.array(v.string())),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_end_date", ["endDate"]),

  // Marcador "seguí leyendo" del lector (#113). Una fila por usuario: el
  // lector no guarda un historial de lectura, guarda dónde quedó.
  readingProgress: defineTable({
    userId: v.id("users"),
    book: v.string(),
    chapter: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  // Referencias abiertas recientemente y guardadas desde el lector (#112/#113).
  // Se guardan por separado del progreso: una persona puede retomar Génesis 4,
  // conservar Juan 3:16 y seguir viendo ambos en sus listas.
  readingRecents: defineTable({
    userId: v.id("users"),
    book: v.string(),
    chapter: v.number(),
    openedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_chapter", ["userId", "book", "chapter"])
    // Capítulos abiertos por día para el dashboard de admin (#235).
    .index("by_opened_at", ["openedAt"]),

  readingBookmarks: defineTable({
    userId: v.id("users"),
    book: v.string(),
    chapter: v.number(),
    verse: v.number(),
    createdAt: v.number(),
    // Nota personal (#167): privada, nunca se comparte ni se manda a la IA.
    // Entra en "Borrar mi historial" y en el borrado de cuenta.
    note: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_user_verse", ["userId", "book", "chapter", "verse"]),

  // Separador del lector: la cinta que uno deja a propósito en una página, como
  // en una Biblia de papel. No es `readingProgress` (que se mueve solo con cada
  // capítulo abierto): el separador se queda donde la persona lo puso hasta que
  // lo mueve o lo quita. Una sola fila por usuario.
  readingSeparators: defineTable({
    userId: v.id("users"),
    book: v.string(),
    chapter: v.number(),
    verse: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  // Subrayados del lector (#168): el resaltador de una Biblia de papel. Una
  // fila por versículo subrayado; cambiar de color parchea la fila. `color` es
  // una llave de la paleta `highlight` de design/tokens.json, nunca un hex:
  // el tono real lo decide el tema (claro u oscuro) al pintar.
  readingHighlights: defineTable({
    userId: v.id("users"),
    book: v.string(),
    chapter: v.number(),
    verse: v.number(),
    color: v.union(v.literal("amber"), v.literal("sage"), v.literal("clay"), v.literal("sand")),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_verse", ["userId", "book", "chapter", "verse"]),

  // Diario de oración (#159): peticiones privadas, abiertas o respondidas.
  // Nunca se comparten ni se mandan a la IA (ningún prompt lee esta tabla).
  // Entran en "Borrar mi historial" y en el borrado de cuenta. `verse` es el
  // versículo del devocional de Sentir desde el que se guardó, si vino de ahí.
  prayerRequests: defineTable({
    userId: v.id("users"),
    text: v.string(),
    createdAt: v.number(),
    answeredAt: v.optional(v.number()),
    answerNote: v.optional(v.string()),
    verse: v.optional(v.object({ book: v.string(), chapter: v.number(), verse: v.number() })),
  }).index("by_user", ["userId"]),

  // Notas de prédica (#232). Privadas, sin IA (convex/sermonNotes.ts). `clientId`
  // lo pone el teléfono para que la cola sin conexión no duplique al reenviar.
  // Entran en "Borrar mi historial" y en el borrado de cuenta.
  sermonNotes: defineTable({
    userId: v.id("users"),
    clientId: v.string(),
    date: v.string(),
    church: v.optional(v.string()),
    preacher: v.optional(v.string()),
    title: v.string(),
    passages: v.array(v.object({ book: v.string(), chapter: v.number(), verse: v.optional(v.number()) })),
    notes: v.string(),
    takeaway: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_client", ["userId", "clientId"]),

  // Versículos para memorizar (#158). Repaso espaciado: `level` es el escalón
  // (hoy, 3, 7, 21 días; convex/memorizeSchedule.ts) y `nextReview` el día de
  // Honduras (YYYY-MM-DD) del próximo repaso. Sin IA: el texto sale del corpus.
  // Entra en el borrado de cuenta.
  memoryVerses: defineTable({
    userId: v.id("users"),
    book: v.string(),
    chapter: v.number(),
    verse: v.number(),
    level: v.number(),
    nextReview: v.string(),
    createdAt: v.number(),
    lastReviewedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_verse", ["userId", "book", "chapter", "verse"]),

  // Feed de versículos (design/oleada-ux.md §Feed de versículos): los ♥ de
  // cada persona. `ref` es la cita del catálogo curado ("Filipenses 4:6-7").
  // Entra en el borrado de cuenta.
  verseFeedLikes: defineTable({
    userId: v.id("users"),
    ref: v.string(),
    createdAt: v.number(),
  })
    .index("by_user", ["userId", "createdAt"])
    .index("by_user_ref", ["userId", "ref"]),

  // Fondo (imagen de IA) y voz (lectura de IA) de cada cita del feed. Se
  // generan una vez por cita (la voz, por versión) y se guardan: contenido
  // editorial global, sin userId. `attempts` frena reintentos que gastan.
  verseFeedMedia: defineTable({
    ref: v.string(),
    kind: v.union(v.literal("image"), v.literal("audio")),
    // Versión bíblica de la voz; "" para la imagen (es la misma en todas).
    version: v.string(),
    storageId: v.optional(v.id("_storage")),
    // Voz: huella del texto que se leyó (convex/verseFeedText.ts). Si no coincide con lo que
    // muestra el feed, la voz no se usa y se vuelve a generar.
    textHash: v.optional(v.string()),
    attempts: v.number(),
    // Reservada por una tanda en curso hasta este momento: dos tandas no pagan la misma cita.
    inProgressUntil: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_ref_kind_version", ["ref", "kind", "version"]),

  // Total de ♥ por cita, de toda la comunidad: lo que ordena "lo más querido"
  // sin recorrer los likes. Anónimo (no guarda quién); el borrado de cuenta
  // descuenta los ♥ de la persona.
  verseFeedStats: defineTable({
    ref: v.string(),
    likes: v.number(),
  })
    .index("by_ref", ["ref"])
    .index("by_likes", ["likes"]),

  // Diagnóstico (convex/telemetry.ts): eventos del embudo y errores de la app.
  // Sin userId a propósito — `installId` es un id aleatorio del teléfono que no
  // se une con la cuenta — y sin contenido. Se borran a los 90 días.
  telemetryEvents: defineTable({
    installId: v.string(),
    name: v.string(),
    module: v.optional(v.union(v.literal("qa"), v.literal("voices"), v.literal("feelings"), v.literal("stories"))),
    // `share_completed` desde "Dedicar" (#202). Lista cerrada en convex/telemetry.ts.
    origin: v.optional(v.literal("dedicated")),
    platform: v.union(v.literal("ios"), v.literal("android"), v.literal("web")),
    build: v.optional(v.string()),
    at: v.number(),
  }).index("by_at", ["at"]),

  clientErrors: defineTable({
    installId: v.string(),
    message: v.string(),
    stack: v.optional(v.string()),
    fatal: v.boolean(),
    platform: v.union(v.literal("ios"), v.literal("android"), v.literal("web")),
    build: v.optional(v.string()),
    at: v.number(),
  }).index("by_at", ["at"]),

  // Plan de lectura anual (#114). Contenido curado versionado en el repo
  // (docs/content/planes/canonico.json, cargado y validado por
  // convex/readingPlanCatalog.ts) — esta tabla es la copia servible, sembrada
  // una vez por `readingPlans.ensurePlanSeeded` (mismo patrón que
  // `dailyDevotionals`). Leer el plan es gratis: no pasa por `convex/quotas.ts`.
  readingPlans: defineTable({
    planId: v.string(),
    name: v.string(),
    description: v.string(),
    totalDays: v.number(),
    days: v.array(
      v.object({
        day: v.number(),
        // Puede ser más de una lectura por día (p. ej. 3-4 capítulos en el plan
        // canónico repartidos parejo a lo largo del año). `verseStart`/`verseEnd`
        // acotan la lectura a un pasaje (recorridos temáticos, #115); sin ellos
        // es el capítulo completo. Campos opcionales: las filas ya sembradas del
        // canónico siguen siendo válidas sin migración.
        readings: v.array(
          v.object({
            book: v.string(),
            chapter: v.number(),
            verseStart: v.optional(v.number()),
            verseEnd: v.optional(v.number()),
          }),
        ),
      }),
    ),
  }).index("by_plan_id", ["planId"]),

  // Progreso de un usuario en un plan. Una fila por (usuario, plan) desde #115:
  // un recorrido corto se sigue a la par del plan anual sin pisarlo. No hay
  // historial de intentos abandonados — reiniciar un plan reemplaza solo la
  // fila de ese plan.
  //
  // Migración desde #114 (una fila por usuario): no hace falta backfill. Cada
  // fila existente ya tiene `planId`, así que ya es una fila (usuario, plan)
  // válida y `by_user_plan` la encuentra tal cual.
  userPlanProgress: defineTable({
    userId: v.id("users"),
    planId: v.string(),
    // Fecha de inicio en el calendario de Honduras (YYYY-MM-DD) — el día 1 del
    // plan corresponde a esta fecha, igual criterio que `dailyDevotionals`.
    startedAt: v.string(),
    // Números de día (1-indexado) que el usuario marcó como leídos. No
    // necesariamente consecutivos: "ponerme al día" permite marcar días
    // salteados sin re-ordenar nada.
    completedDays: v.array(v.number()),
    currentStreak: v.number(),
    longestStreak: v.number(),
    // Fecha (Honduras) de la última vez que se marcó un día como leído — la
    // racha se calcula contra el calendario real, no contra el día del plan,
    // para que ponerse al día en una sola sesión no infle la racha.
    lastCompletedDate: v.optional(v.string()),
    // Última vez (ms) que el usuario empezó el plan o marcó un día — define
    // cuál es "el plan abierto más recientemente" para el recordatorio diario
    // (#153). Opcional: las filas viejas caen a `_creationTime`.
    lastActivityAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_user_plan", ["userId", "planId"]),

  // Plan en grupo cerrado (#185, cierra #162). El nombre del grupo no se
  // guarda: se deriva de `kind` (lista fija) y del plan, para que no haya
  // texto libre de usuarios que moderar (docs/spikes/moderacion-contenido-usuarios.md).
  readingGroups: defineTable({
    planId: v.string(),
    kind: v.union(
      v.literal("familia"),
      v.literal("celula"),
      v.literal("escuela-dominical"),
      v.literal("jovenes"),
      v.literal("amigos"),
    ),
    // Quien está a cargo: puede cambiar el link. Si sale, pasa a quien entró primero.
    ownerId: v.id("users"),
    // Token del link de invitación (`bibleai://grupo?token=…`). Se puede rotar.
    inviteToken: v.string(),
    createdAt: v.number(),
  }).index("by_invite_token", ["inviteToken"]),

  // Una fila por (grupo, persona). Lo único que se comparte es el avance del
  // plan, que se lee de `userPlanProgress` — acá no se copia nada.
  readingGroupMembers: defineTable({
    groupId: v.id("readingGroups"),
    userId: v.id("users"),
    joinedAt: v.number(),
  })
    .index("by_group", ["groupId"])
    .index("by_user", ["userId"])
    .index("by_group_user", ["groupId", "userId"]),

  // ── Transversales (#4 / quotas) ─────────────────────────
  usage: defineTable({
    userId: v.id("users"),
    module: v.union(
      v.literal("qa"),
      v.literal("voices"),
      v.literal("feelings"),
      v.literal("stories"),
      v.literal("verseImage"),
    ),
    // Día de Honduras ("2026-08-18"). Filas viejas de historias dicen
    // "lifetime" (antes era una por cuenta); ya no se leen.
    day: v.string(),
    // Usos del día. También cuenta los de Pro, que no tienen límite: así el
    // uso por función incluye a todos.
    count: v.number(),
    // La cuenta gratis llegó al límite de este módulo ese día.
    limitHit: v.optional(v.boolean()),
  })
    .index("by_user_module_day", ["userId", "module", "day"])
    // Uso por módulo y día para el dashboard de admin (#235).
    .index("by_day", ["day"]),

  entitlements: defineTable({
    userId: v.id("users"),
    isPro: v.boolean(),
    expiresAt: v.optional(v.number()),
    source: v.string(), // "revenuecat_webhook" · "beta_manual" · "test_mode"
    updatedAt: v.number(),
    // Primer cobro real (conversión): conversiones nuevas por día. Una prueba
    // gratis no lo fija; lo fija la conversión de la prueba (docs/premium.md).
    firstProAt: v.optional(v.number()),
    // Del último evento de RevenueCat: `period_type` ("TRIAL" · "INTRO" ·
    // "NORMAL" · …) y `product_id` (`pro_monthly` · `pro_annual`).
    periodType: v.optional(v.string()),
    productId: v.optional(v.string()),
    // Inicio de la prueba gratis de 7 días y, si pagó, cuándo se convirtió.
    trialStartedAt: v.optional(v.number()),
    trialConvertedAt: v.optional(v.number()),
  }).index("by_user", ["userId"]),

  // Historial compartido (Voces, Q&A, Sentimiento). #35 borra estas filas
  // de verdad — no hay `deleted: true`.
  conversations: defineTable({
    userId: v.id("users"),
    module: v.union(v.literal("qa"), v.literal("voices"), v.literal("feelings")),
    characterId: v.optional(v.string()),
    createdAt: v.number(),
    // Preguntar (#191): una conversación por tema. Opcionales porque la
    // conversación única de antes no los tiene — se resuelven al leer.
    title: v.optional(v.string()),
    passage: v.optional(v.object({ book: v.string(), chapter: v.number(), verse: v.optional(v.number()) })),
    updatedAt: v.optional(v.number()),
  })
    .index("by_user_module", ["userId", "module"])
    .index("by_user_module_updated", ["userId", "module", "updatedAt"]),

  messages: defineTable({
    conversationId: v.id("conversations"),
    role: v.union(v.literal("user"), v.literal("assistant")),
    text: v.string(),
    devotional: v.optional(
      v.object({
        title: v.string(),
        reflection: v.string(),
        prayer: v.string(),
        citation: v.object({
          book: v.string(),
          chapter: v.number(),
          verse: v.number(),
          version: v.string(),
          text: v.string(),
        }),
      }),
    ),
    citations: v.optional(
      v.array(
        v.object({
          book: v.string(),
          chapter: v.number(),
          verse: v.number(),
          version: v.string(),
          verseId: v.id("verses"),
          text: v.string(),
        }),
      ),
    ),
  }).index("by_conversation", ["conversationId"]),

  // ── Amigos y chat 1 a 1 (1.0.3) ─────────────────────────
  // Una fila por par de personas, solicitud o amistad. `userA` < `userB` (por
  // id) para que el par tenga una sola fila sin importar quién la pidió. Las
  // tablas `conversations`/`messages` son del chat con IA: esto va aparte.
  friendships: defineTable({
    userA: v.id("users"),
    userB: v.id("users"),
    requestedBy: v.id("users"),
    status: v.union(v.literal("pending"), v.literal("accepted")),
    createdAt: v.number(),
    acceptedAt: v.optional(v.number()),
    lastMessageAt: v.optional(v.number()),
    // Número del último mensaje (cada mensaje lleva el suyo en `seq`) y hasta
    // cuál leyó cada lado: dos mensajes del mismo milisegundo no se confunden.
    // Opcionales: las filas y mensajes de antes se comparan por fecha.
    messageSeq: v.optional(v.number()),
    readSeqA: v.optional(v.number()),
    readSeqB: v.optional(v.number()),
    // Hasta dónde leyó cada lado, en fecha ("Visto").
    readAtA: v.optional(v.number()),
    readAtB: v.optional(v.number()),
    // Mensajes sin leer de cada lado y la vista previa del último, al día con
    // cada envío y cada "leído": la lista de amigos y los contadores no leen
    // mensajes. Opcionales: una fila sin ellos cuenta como cero / sin mensajes.
    unreadA: v.optional(v.number()),
    unreadB: v.optional(v.number()),
    lastMessage: v.optional(
      v.object({
        senderId: v.id("users"),
        kind: v.union(v.literal("text"), v.literal("verse")),
        // Texto en una línea y recortado, o la cita del versículo.
        snippet: v.string(),
      }),
    ),
  })
    .index("by_userA", ["userA"])
    .index("by_userB", ["userB"])
    .index("by_pair", ["userA", "userB"]),

  // Mensajes entre amigos. El texto de un versículo lo pone el servidor desde
  // la Biblia cargada (regla dura #4), nunca el teléfono.
  directMessages: defineTable({
    friendshipId: v.id("friendships"),
    senderId: v.id("users"),
    kind: v.union(v.literal("text"), v.literal("verse")),
    text: v.optional(v.string()),
    verse: v.optional(
      v.object({
        book: v.string(),
        chapter: v.number(),
        verse: v.number(),
        verseEnd: v.optional(v.number()),
        version: v.string(),
        text: v.string(),
      }),
    ),
    createdAt: v.number(),
    // Orden dentro de la amistad (`friendships.messageSeq`). Falta en los de antes.
    seq: v.optional(v.number()),
  })
    .index("by_friendship", ["friendshipId", "createdAt"])
    .index("by_sender", ["senderId", "createdAt"]),

  // Teléfonos que reciben avisos push de esta cuenta (`convex/push.ts`). Un
  // token es de un solo teléfono: si otra cuenta entra en ese teléfono, la
  // fila pasa a ella. Se borra al cerrar sesión o cuando Expo dice que el
  // teléfono ya no existe.
  pushTokens: defineTable({
    userId: v.id("users"),
    token: v.string(),
    platform: v.union(v.literal("ios"), v.literal("android")),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId", "updatedAt"])
    .index("by_token", ["token"]),

  // Límite de ritmo de mensajes (balde de fichas, `takeRateToken`). Aparte de
  // `directMessages` para que borrar la conversación no lo reinicie.
  friendRates: defineTable({
    userId: v.id("users"),
    tokens: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  // Historial de solicitudes de amistad: "sent" por cada una que se mandó
  // (aunque después se cancele) y "declined" cuando la otra persona la rechazó.
  // Sostiene los topes por día, por destinatario y la espera después de un
  // rechazo. Lo de más de una semana se va borrando al pedir otra.
  friendRequestEvents: defineTable({
    requesterId: v.id("users"),
    targetId: v.id("users"),
    kind: v.union(v.literal("sent"), v.literal("declined")),
    createdAt: v.number(),
  })
    .index("by_requester", ["requesterId", "kind", "createdAt"])
    .index("by_requester_target", ["requesterId", "targetId", "kind", "createdAt"])
    .index("by_requester_created", ["requesterId", "createdAt"])
    .index("by_target", ["targetId"]),

  // Contadores de Amigos por día (Honduras), repartidos en unas pocas filas
  // para que dos envíos a la vez no choquen: mensajes, amistades que empezaron
  // y que terminaron, reportes por motivo y bloqueos. El dashboard suma estas
  // filas chicas y no lee amistades, mensajes ni reportes. Los opcionales
  // faltan en las filas de antes.
  friendDailyStats: defineTable({
    day: v.string(),
    shard: v.number(),
    messages: v.number(),
    accepted: v.optional(v.number()),
    ended: v.optional(v.number()),
    blocks: v.optional(v.number()),
    reports: v.optional(v.record(v.string(), v.number())),
  }).index("by_day_shard", ["day", "shard"]),

  // Bloquear borra la amistad y oculta todo en los dos sentidos; quien quedó
  // bloqueado no puede volver a pedir amistad. No se le avisa.
  userBlocks: defineTable({
    blockerId: v.id("users"),
    blockedId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_blocker", ["blockerId", "blockedId"])
    .index("by_blocked", ["blockedId", "blockerId"]),

  // Reportes para el fundador (docs/spikes/moderacion-contenido-usuarios.md §3):
  // un motivo de una lista fija, sin texto libre. `evidence` es copia de lo
  // reportado, porque bloquear después borra la conversación.
  userReports: defineTable({
    reporterId: v.id("users"),
    reportedId: v.id("users"),
    reason: v.union(
      v.literal("estafa"),
      v.literal("ofensivo"),
      v.literal("sexual"),
      v.literal("privado"),
      v.literal("peligro"),
    ),
    messageId: v.optional(v.id("directMessages")),
    evidence: v.array(v.object({ text: v.string(), createdAt: v.number() })),
    // Si cuenta para la suspensión automática (`reportCountsForSuspension`).
    // Los demás esperan revisión a mano.
    countsForSuspension: v.optional(v.boolean()),
    createdAt: v.number(),
  })
    .index("by_reporter", ["reporterId", "createdAt"])
    .index("by_reported", ["reportedId"])
    .index("by_created", ["createdAt"]),

  // Una fila chica por par (reportado, quien reporta), al día con cada
  // reporte: la suspensión automática cuenta estas filas y no lee la evidencia
  // de `userReports`. `qualifiedAt` es el último reporte del par que contó.
  userReportPairs: defineTable({
    reportedId: v.id("users"),
    reporterId: v.id("users"),
    qualifiedAt: v.optional(v.number()),
  })
    .index("by_reported_reporter", ["reportedId", "reporterId"])
    .index("by_reported_qualified", ["reportedId", "qualifiedAt"])
    .index("by_reporter", ["reporterId"]),

  stories: defineTable({
    userId: v.id("users"),
    catalogId: v.string(),
    status: v.union(v.literal("generating"), v.literal("ready"), v.literal("failed")),
    scenes: v.array(v.object({
      id: v.string(),
      order: v.number(),
      title: v.string(),
      narration: v.string(),
      reference: v.string(),
      status: v.union(v.literal("generating"), v.literal("ready"), v.literal("failed")),
      storageId: v.optional(v.id("_storage")),
    })),
    createdAt: v.number(),
  }).index("by_user_catalog", ["userId", "catalogId"]),
});
