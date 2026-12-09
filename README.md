# chatbot

Asistente de citas por WhatsApp para los negocios de `backManagementQuotes`. El primer objetivo es que un cliente pueda preguntar por precio y disponibilidad, llegar a una reserva y pedir ayuda a recepción desde el mismo chat. El backend de citas conserva la agenda, las reglas de reserva y la ficha del cliente. La IA interpreta lo que escribe el cliente y utiliza esos datos para responder.

Revisión del backend `development` en el commit `68423fc`, realizada el 30 de noviembre de 2026.

## Probar el bot en la terminal

```bash
npm --prefix "$HOME/Documents/GitHub/chatbot" run demo
```

Escribe «Hola», «Quiero un corte», «Quiero una reserva» y «Mañana en la tarde». Si hay varios cortes en el catálogo, el bot te pide que elijas uno. Prueba también «servicios», «quiero otro», «listo, muchas gracias» y «¿qué otra cosa tienes?». El agradecimiento cierra la consulta pendiente y el bot atiende la nueva pregunta. La demo usa datos simulados. Escribe `reiniciar` para empezar otra conversación o `salir` para cerrar. También funcionan `/reiniciar` y `/salir`.

Para ver los nombres y sus tarifas juntos, escribe «¿Cuánto cuestan todos los servicios?» o «Lista de precios». Si el catálogo ocupa varias páginas, escribe «más» para continuar.

Después de elegir un servicio, prueba «q dias teines libre», «para después de tres días a las 12 pm» y «dame una de la 10». El bot revisa hasta siete días para mostrar hasta tres fechas con cupos. Si la hora puede corresponder a varias fechas, te pide elegir una. Consulta «¿quedó reservado?» para ver cómo confirmar la cita en la app o con recepción.

Puedes escribir un día de la semana o una fecha completa, como «miércoles 2 de diciembre de 2026». El bot muestra ese mismo formato en sus respuestas de agenda.

Para probar esas preguntas con datos del negocio, arranca `backManagementQuotes`, configura `CHATBOT_BACKEND_URL` y `CHATBOT_TENANT_SLUG` en `.env`, y ejecuta `npm run demo -- --backend`. Escribe el nombre de un servicio de ese negocio. La conversación se ejecuta en la terminal y consulta las rutas públicas de catálogo y disponibilidad del backend.

## Usar Flowise con el bot de citas

Flowise interpreta las frases que las reglas locales necesitan aclarar. El Agentflow extrae la intención, el servicio, el profesional y la fecha u hora. También puede reconocer el tema de una pregunta frecuente. El backend valida estos datos y responde con su catálogo, su agenda y sus respuestas publicadas. Los saludos y las consultas que el bot resuelve localmente no consumen tokens de Gemini.

1. Desde `chatbot`, ejecuta `npm run flowise:export`. Genera `data/flowise-citas.json` a partir de la plantilla de salida estructurada de la copia vecina `../flowise`. Si la copia está en otra ubicación, pasa su ruta con `npm run flowise:export -- /ruta/flowise`.
2. Inicia la copia compilada con `cd ~/Documents/GitHub/flowise` y `HOST=127.0.0.1 npm start`. Abre `http://127.0.0.1:3000`, crea un **Agentflow** y selecciona **Load Agents** en su menú de configuración para cargar el JSON. En el nodo **LLM**, selecciona tu credencial de **Google Generative AI**, verifica el modelo y guarda el flujo. [Agentflow V2](https://docs.flowiseai.com/using-flowise/agentflowv2)
3. Abre **API Endpoint** en el flujo guardado. El ID es el segmento que sigue a `/api/v1/prediction/`. La URL del `.env` es la dirección base de Flowise. Si asignas una clave al flujo, colócala en `CHATBOT_FLOWISE_API_KEY`. Esa clave autentica al chatbot con Flowise. La clave de Gemini se configura en el nodo LLM. [Prediction API](https://docs.flowiseai.com/using-flowise/prediction)

```dotenv
CHATBOT_FLOWISE_URL=http://127.0.0.1:3000
CHATBOT_FLOWISE_FLOW_ID=ID_DEL_AGENTFLOW_GUARDADO
CHATBOT_FLOWISE_API_KEY=
```

Prueba con `npm run demo -- --ai`. Para consultar el catálogo y los cupos reales de desarrollo, usa `npm run demo -- --backend --ai`. Empieza con «buenas» y luego escribe una consulta con el nombre de un servicio del catálogo, como «¿Me puede hacer un campito pal corte clásico el viernes al final del día?».

Para el webhook integrado de WhatsApp, agrega las mismas tres variables con el prefijo `ASSISTANT_` en el `.env` de `backManagementQuotes` y reinicia ese backend. Flowise tiene prioridad sobre el proveedor directo cuando está configurado. Si falla la llamada, el bot pide aclaración o usa el flujo habitual de recepción. Para usarlo desde otro equipo o desde un contenedor, configura una URL HTTPS alcanzable por ese proceso y una clave de Flowise.

El flujo usa una llamada a Gemini por consulta delegada. Recibe el turno actual con correos y números largos enmascarados y el contexto que necesita para interpretarlo. Flowise puede guardar ejecuciones y mensajes en su propio almacenamiento. Los cupos, las reservas y la ficha de cliente siguen en la base del backend.

## Evaluación de conversaciones

```bash
npm run test:conversation
npm test
```

La primera orden verifica frases y conversaciones completas con fechas y datos fijos. Cubre saludos informales, catálogos, precios, citas, preguntas frecuentes, recepción, cambios de servicio, fechas locales, horas exactas, «otro día» y «otra hora». Comprueba el servicio y la fecha consultados, los horarios mostrados y la continuidad de la reserva. La segunda ejecuta también las pruebas de WhatsApp simulado, Flowise, deduplicación, bandeja y salida de la demo.

La primera corrida detectó 46 fallos en 128 casos en la demo y 77 en el asistente del backend. Después de las correcciones iniciales, ambas implementaciones pasaron los 136 escenarios de conversación. La matriz incorpora además agradecimientos, rechazos, formas de pedir alternativas y el diálogo completo con un solo servicio. Usa una fecha fija y reproduce cada error con un caso automatizado antes de volver a la prueba manual.

| Caso publicado | Escala y resultado | Qué aporta a esta evaluación |
| --- | --- | --- |
| NASTIA, asistente de citas por voz | 1.734 diálogos de 385 usuarios. El sistema completó el 88 % de las tareas según su métrica STC. | Medir conversaciones completas y cambios de preferencias, además de preguntas aisladas. [Estudio NASTIA](https://www.microsoft.com/en-us/research/wp-content/uploads/2017/07/nastia_final.pdf) |
| MultiWOZ, evaluación de diálogos de reservas y otros servicios | 1.000 diálogos de prueba. El modelo con atención obtuvo 60,96 % en la métrica de éxito de la tabla 4. | Comprobar que se conserva la opción pedida y se entregan los datos solicitados. [Estudio MultiWOZ](https://aclanthology.org/D18-1547.pdf) |
| CheckList, pruebas de comportamiento | En el estudio de usuarios, el grupo que usó CheckList creó el doble de pruebas y encontró casi el triple de fallos. | Probar variaciones de una misma intención y cambios que sí deben producir otra respuesta. [Estudio CheckList](https://aclanthology.org/2020.acl-main.442/) |

Estas cifras describen estudios distintos. Para esta entrega, el criterio interno es que pasen todos los escenarios automatizados del piloto. En una comparación de modelos, medir por separado intención correcta, servicio y fecha correctos, transferencias prematuras y latencia. La referencia sigue siendo el resultado esperado de cada turno y la consulta enviada al backend. [Pruebas por turno en Dialogflow CX](https://docs.cloud.google.com/dialogflow/cx/docs/concept/test-case)

El LLM es opcional y se invoca cuando las reglas y el catálogo necesitan ayuda para interpretar texto libre. Recibe una parte del mensaje con números largos y correos enmascarados, el catálogo abreviado y la intención pendiente. Devuelve un JSON validado. El asistente confirma el servicio contra el catálogo y obtiene precios y cupos del backend. Si falla el proveedor, el bot sigue con las reglas locales.

Con `CHATBOT_AI_URL`, `CHATBOT_AI_MODEL` y `CHATBOT_AI_KEY` configurados, `npm run demo -- --backend --ai` habilita el modelo para comparar su comportamiento con la demo regular. Gemini ofrece un endpoint compatible con Chat Completions. Las pruebas automatizadas usan un proveedor simulado. [API compatible de Gemini](https://ai.google.dev/gemini-api/docs/openai)

En `backManagementQuotes`, la misma matriz se ejecuta con `npm test -- tests/unit/whatsapp-conversation.test.ts`. Las pruebas de integración reproducen el webhook de WhatsApp con una base MySQL de prueba y Meta simulada, incluidos el contexto guardado entre turnos y el pase a recepción.

## Usar el canal de backManagementQuotes

El backend ya recibe mensajes de WhatsApp, ejecuta el asistente, registra conversaciones en MySQL y permite atenderlas desde su API de chat. En esta modalidad, `chatbot` funciona como cliente de consulta por HTTP. El proceso del backend atiende el número, ejecuta el worker y gestiona los recordatorios.

Para ejecutar la versión integrada en local, aplica la migración `20261130120000_whatsapp_canal` a la base MySQL de desarrollo configurada en `backManagementQuotes` y arranca el API.

```bash
npm --prefix "$HOME/Documents/GitHub/backManagementQuotes" run prisma:deploy
npm --prefix "$HOME/Documents/GitHub/backManagementQuotes" run prisma:generate
npm --prefix "$HOME/Documents/GitHub/backManagementQuotes" run dev
```

En otra terminal, usa el `accessToken` de una sesión del equipo del negocio (contexto `staff`). Se obtiene iniciando sesión en el backend o seleccionando el contexto del negocio con la colección Postman de `backManagementQuotes`. El dueño puede abrir la bandeja y administrar el asistente cuando el negocio tiene los módulos correspondientes.

```zsh
cd "$HOME/Documents/GitHub/chatbot"
export CHATBOT_BACKEND_URL=http://127.0.0.1:4000
read -rs 'CHATBOT_BACKEND_STAFF_TOKEN?Pega el accessToken del backend: '
export CHATBOT_BACKEND_STAFF_TOKEN

npm run backend -- settings
npm run backend -- articles
npm run backend -- inbox waiting
npm run backend -- messages 123
```

Sustituye `123` por un ID de conversación de la bandeja. `settings` y `articles` requieren el módulo `INTEGRATIONS` y el permiso `assistant:manage`. La bandeja usa `CHAT` y `chat:clients` en el contexto del negocio. Si `settings` devuelve `connected: false`, conecta el número en Integraciones. Una vez conectado, si `enabled` es `false`, los mensajes entran a recepción hasta que el dueño active el asistente mediante `PUT /api/v1/assistant/settings` con `{"enabled":true}`.

La colección Postman del backend permite publicar preguntas, tomar una conversación, enviarla de vuelta al bot y responder por WhatsApp. En Meta, el callback del número integrado es la `webhookUrl` que devuelve `GET /api/v1/tenant/integrations`. Para configurar IA en esta modalidad, usa las variables `ASSISTANT_AI_URL`, `ASSISTANT_AI_MODEL` y `ASSISTANT_AI_KEY` del **backend**.

## Ejecutar el piloto independiente

El piloto atiende un negocio y un número de WhatsApp. Responde en español, consulta precios y cupos del backend, lee las preguntas frecuentes y guarda conversaciones en una bandeja local. Si el cliente necesita reservar, recibe el enlace a la app del negocio. Si pide a una persona, el bot pasa el chat a recepción.

El cliente conversa por texto. Puede decir «quiubo», «¿cuánto vale el corte?» o «me sirve el viernes a las tres» con sus propias palabras. El bot consulta la agenda y pide solo el dato que le falta. Los mensajes seguidos se agrupan después de cuatro segundos sin texto nuevo de esa conversación. `CHATBOT_DEBOUNCE_MS` controla la espera. El procesamiento corre después de que el webhook confirma la recepción.

1. Con Node.js 22.13 o posterior, crea `.env` desde `.env.example` si todavía no existe. Define `CHATBOT_BACKEND_URL` y `CHATBOT_TENANT_SLUG` para un negocio activo con agenda. Configura su zona en `CHATBOT_TIMEZONE` y el enlace HTTPS de su app en `CHATBOT_BOOKING_URL`.
2. Usa el número de prueba de Meta e indica el ID del número, la versión de Graph API, el token de acceso y el secreto de app en las variables `WHATSAPP_*`. Elige también un `WHATSAPP_VERIFY_TOKEN` aleatorio de al menos 16 caracteres. Meta lo usa para verificar el callback. [Configuración de webhooks de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview)
3. Ejecuta `npm test` para probar el flujo con datos simulados y `npm start` para iniciar el servicio. `GET /health` comprueba que responde en el puerto 4100 por defecto.
4. En la aplicación de prueba, registra una URL HTTPS que apunte a `/webhooks/whatsapp`, introduce el mismo token de verificación y suscríbete a `messages`. Usa el número de prueba para conservar cualquier webhook de producción del backend. Escribe «servicios», «¿Cuánto cuesta manicure?» o «¿Hay cupos mañana en la tarde?» desde un destinatario habilitado. [WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/)

Para agregar direcciones, políticas u horarios, copia `knowledge.example.json` y apunta `CHATBOT_KNOWLEDGE_FILE` a tu archivo. Cada artículo tiene frases de búsqueda en `aliases` y una respuesta aprobada en `answer`. `branches` relaciona los IDs públicos de sede con el nombre que debe ver el cliente. Reinicia el servicio después de editarlo.

El reconocimiento de frases habituales funciona con reglas locales. Para activar el modelo de IA, configura `CHATBOT_AI_URL` con el endpoint HTTPS de Chat Completions de tu proveedor, `CHATBOT_AI_MODEL` con un modelo que acepte salida JSON y `CHATBOT_AI_KEY` con su clave. El modelo interpreta solicitudes que las reglas no resuelven por completo. Recibe un fragmento del mensaje actual y la fecha local. El backend proporciona los precios y horarios con los que responde el asistente.

Para usar Gemini con el adaptador, el endpoint completo es `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`. Selecciona un modelo con salida JSON disponible en tu proyecto. [API compatible de Gemini](https://ai.google.dev/gemini-api/docs/openai)

### Bandeja de recepción

En el mismo equipo y directorio donde se ejecuta el piloto, usa estos comandos. Sustituye `1` por el ID que muestra la bandeja.

```bash
npm run inbox -- list
npm run inbox -- show 1
npm run inbox -- take 1 "Recepción"
npm run inbox -- reply 1 "Con gusto te ayudo con tu cita."
npm run inbox -- resume 1
```

`take` pausa las respuestas automáticas pendientes y asigna la conversación. `reply` encola una respuesta del operador para enviarla dentro de la ventana de 24 horas del cliente. El historial muestra su estado de envío. `resume` devuelve al bot los próximos mensajes. Los avisos con estado `uncertain` se conservan para revisión y requieren verificar la entrega antes de responder de nuevo. [Política de mensajería de WhatsApp](https://business.whatsapp.com/policy)

En el modo combinado, ejecuta un solo proceso `npm start` por base SQLite. Usa un archivo distinto por negocio y número. `CHATBOT_DB` guarda mensajes, contactos y estados. Para correr el webhook y el procesador en procesos separados, usa las instrucciones de la cola. Los recordatorios siguen a cargo del backend de citas.

## Qué existe en el backend

| Capacidad | Código verificado | Cómo se usa |
| --- | --- | --- |
| WhatsApp por negocio | `src/modules/integrations/integrations.service.ts` valida la firma y enruta los eventos. `src/modules/whatsapp/whatsapp-channel.service.ts` procesa mensajes y estados de entrega. | Un número asociado a la integración del negocio. El worker guarda, agrupa y responde los mensajes o los pasa a recepción. |
| Catálogo y agenda | `src/modules/public/public.routes.ts` publica servicios, profesionales y cupos. `src/modules/catalog/catalog.service.ts` calcula precio, duración y anticipo efectivos por profesional. `src/modules/agenda/appointments.service.ts` verifica disponibilidad al reservar y bloquea la fila del profesional en la transacción. | El asistente del backend consulta esos mismos servicios y envía el enlace de la app para completar la reserva. |
| Reservas y anticipos | `src/modules/agenda/agenda.routes.ts` permite al cliente autenticado consultar, reservar y cancelar. La reprogramación es una operación del equipo. `src/modules/integrations/online-payments.service.ts` integra Wompi para Colombia en COP. | Empezar con un enlace a la app para reservar. Para operar en el chat, vincular la identidad y reutilizar las reglas del cliente. Recepción atiende las primeras solicitudes de reprogramación. |
| Consentimiento y recordatorios | `src/modules/notifications/notifications.service.ts` y `src/jobs.ts` gestionan recordatorios, reintentos y avisos por plantilla. El envío verifica consentimiento y horario vigente. | Configurar las plantillas de notificación en Integraciones y registrar la autorización del cliente. |
| Chat y clientes | `src/modules/chat/` incluye la bandeja WhatsApp, mensajes cifrados, asignación y tiempo real. Prisma guarda el contacto del canal en `WaContact`. | La recepción toma, responde y devuelve el chat al asistente. La vinculación de identidad con la ficha de cliente queda para el flujo de reservas autenticadas. |
| Dueño y plataforma | `src/modules/dashboard/` y `src/modules/reports/` tienen datos de citas, ocupación y clientes. `src/modules/platform/` gestiona negocios y planes. `src/modules/support/` gestiona casos entre el negocio y la plataforma. | Añadir métricas del canal por negocio y un tablero agregado para administrar la plataforma. El pase a recepción se implementa en el chat del negocio. |

## Qué gana cada usuario

| Usuario | Funciones prioritarias | Resultado medible |
| --- | --- | --- |
| Cliente | Preguntar precios y horarios, elegir sede o profesional, reservar desde un enlace, recibir recordatorios y pedir a una persona. Tras vincular su identidad, consultar o cancelar sus propias citas. | Tiempo hasta la primera respuesta y porcentaje de conversaciones que terminan en reserva. |
| Dueño | Publicar respuestas y políticas, fijar horarios de atención, ver la cola de recepción y consultar citas, ocupación y ausencias por sede. | Conversión, inasistencia y conversaciones pendientes por sede. |
| Recepción y profesionales | Tomar un chat con su contexto, ofrecer otro cupo desde la agenda y continuar la conversación en WhatsApp desde la bandeja. Los profesionales consultan la agenda que su rol les permite ver. | Tiempo de espera para atención humana y volumen de consultas resueltas. |
| Administrador de la plataforma | Activar el servicio por negocio o plan, ver estado de cada número, errores de entrega, uso y costo, y atender incidencias en el soporte existente. | Negocios activos, tasa de entrega, fallos, costo por reserva y volumen por empresa. |

## Cómo responde el bot

El piloto independiente conserva el flujo para pruebas locales. El canal integrado ejecuta ese flujo en `backManagementQuotes` y usa la misma base y permisos que el resto de la plataforma. El adaptador de este repositorio permite consultar sus rutas públicas y las rutas de lectura habilitadas para el equipo.

```mermaid
flowchart LR
    WhatsApp[WhatsApp del negocio] <--> Meta[Meta WhatsApp Cloud API]
    Meta <--> Webhook[Webhook y cola persistente del piloto]
    Webhook <--> Bot[Conversación por texto agrupado]
    Bot <--> IA[IA para texto que requiere interpretación]
    Bot --> Conocimiento[Preguntas frecuentes del negocio]
    Bot <--> Backend[API pública de backManagementQuotes]
    Backend <--> DB[(MySQL y Prisma)]
    Bot <--> Conversaciones[(Contactos y conversaciones en SQLite)]
    Conversaciones <--> Equipo[Bandeja de recepción]
```

### Arquitectura de datos para producción

**MySQL 8 y Prisma en `backManagementQuotes` son la fuente de verdad.** El bot pide datos y operaciones a los servicios de ese backend.

| Pieza de la guía | Adaptación a `backManagementQuotes` |
| --- | --- |
| Contacto por teléfono y estado de CRM | `WaContact` guarda la identidad de WhatsApp dentro del negocio. La vinculación con una ficha `Client` requiere un flujo de identidad verificada para operar sobre sus citas. |
| Mensajes y pase a humano | `Conversation` y `Message` guardan el canal WhatsApp, responsable, estado del bot, motivo de pase, mensajes cifrados y entrega. La bandeja aplica permisos del backend y recibe eventos por Socket.io. |
| Idempotencia del webhook | `Integration` identifica el número. `WebhookEvent` deduplica por integración y evento externo. El mensaje pendiente se guarda antes de responder a Meta. |
| Citas y disponibilidad de calendario | Consultar catálogo y agenda existentes. Las reservas futuras delegan en `AppointmentService`, que valida horario y sede, calcula precio y anticipo, bloquea las filas del profesional y del cliente y verifica solapamientos. El backend devuelve `SLOT_TAKEN` si alguien ocupó el horario. |
| Recordatorio de 24 horas | `Notification`, `NotificationService` y `startJobs` mantienen los avisos y verifican vigencia y consentimiento al enviar por WhatsApp. |
| Base de conocimiento y búsqueda semántica | El piloto usa un JSON editable. El backend guarda preguntas, frases alternativas, respuestas y versiones en `KnowledgeArticle`. El asistente consulta los artículos publicados del negocio. |

El backend guarda la cola, el historial y las preguntas del canal en MySQL. Las conversaciones creadas antes con la SQLite del piloto quedan en esa base de pruebas.

### Cola y despliegue

El repositorio independiente ya puede correr el webhook y el worker en procesos separados, en el mismo host con una base SQLite compartida. El webhook valida la firma, confirma la transacción y responde a Meta. Después programa las conversaciones disponibles. BullMQ identifica cada trabajo por negocio, número y conversación y transporta solo el ID local. El worker vuelve a revisar los pendientes, agrupa las ráfagas según el momento guardado en SQLite y respeta el pase a humano. Si Redis se interrumpe, el worker vuelve a programar los pendientes al recuperarse. [Identificadores de trabajo de BullMQ](https://docs.bullmq.io/guide/jobs/job-ids)

```bash
npm ci
npm run webhook
# En otra terminal del mismo repositorio
npm run worker
```

Configura `CHATBOT_REDIS_URL` en ambos procesos, por ejemplo `redis://127.0.0.1:6379`. El webhook necesita el secreto y el token de verificación de Meta. El worker necesita el token de envío, la versión de Graph, el origen del backend y la configuración del asistente. Ambos comparten `CHATBOT_DB`, el slug del negocio y el ID del número. `CHATBOT_WORKER_CONCURRENCY` controla cuántas conversaciones ejecuta un worker a la vez. Sin URL de Redis, la pareja `webhook` y `worker` funciona con un solo worker que lee SQLite periódicamente. `npm start` conserva el modo combinado cuando Redis está vacío.

`docker compose up --build` levanta Redis, webhook y worker con un volumen compartido. Ajusta `CHATBOT_DOCKER_BACKEND_URL` si el API se encuentra en otro host. El webhook queda en el puerto local 4100 y responde en `/health`. Para conectar Meta, publica ese proceso mediante un proxy HTTPS. La configuración incluida usa persistencia AOF y política `noeviction` para Redis. [compose.yml](compose.yml) · [Configuración de BullMQ para producción](https://docs.bullmq.io/guide/going-to-production)

```bash
CHATBOT_TEST_REDIS_URL=redis://127.0.0.1:6379 node --test test/queue.integration.test.mjs
```

La prueba genera 1.200 conversaciones y 4.800 mensajes con datos ficticios, mide la latencia de recepción y verifica una respuesta por contacto. Para estimar capacidad de producción, usa tráfico representativo, MySQL y los límites reales de los proveedores. La prueba local usa respuestas simuladas de IA y Meta.

El canal integrado de `backManagementQuotes` mantiene las citas, clientes, historial, cola del canal y recordatorios en MySQL con Prisma. El modo separado de este repositorio valida la arquitectura en un solo host. Para operar el canal integrado en varios hosts, queda conectar BullMQ a la cola y a los eventos del backend, usando MySQL como persistencia durable.

### Interpretación con IA

Con `CHATBOT_AI_FORMAT=tools` en el piloto o `ASSISTANT_AI_FORMAT=tools` en el backend, un proveedor compatible con Chat Completions devuelve la llamada `interpretar_consulta`. El modelo identifica intención, servicio, profesional, fecha y hora. El asistente verifica servicio y profesional en el catálogo y consulta la agenda para mostrar cupos. Puedes usar el formato `json` con el mismo contrato o probar el piloto con `npm run demo -- --backend --ai`. [OpenAI Function Calling](https://developers.openai.com/api/docs/guides/function-calling) · [Compatibilidad de Gemini](https://aistudio.google.com/docs/openai#function-calling)

El bot responde con texto y usa Gemini cuando las reglas necesitan interpretar la consulta. Para preguntas frecuentes redactadas de otra manera, Gemini recibe temas de hasta doce artículos del negocio con identificadores temporales. El código comprueba el identificador y responde con el texto publicado. Una frase como «Me queda bien el viernes a las tres» vuelve a consultar la disponibilidad para ese servicio y profesional. La confirmación se completa en la app o con recepción.

### Ingesta de conocimiento

```bash
npm run knowledge:import -- knowledge.example.json
npm run knowledge:import -- knowledge.example.json --apply
```

La primera orden valida el archivo. La segunda usa `CHATBOT_BACKEND_STAFF_TOKEN` con el permiso `assistant:manage` y guarda borradores nuevos en el backend. Se omiten preguntas que ya existen en la misma sede. Los archivos JSON pueden incluir preguntas, respuestas, alias y `branchId`. Texto, Markdown y PDF con capa de texto se fragmentan en borradores para revisar. El formato PDF usa `pdftotext` de Poppler. Conserva precios, servicios y disponibilidad en el catálogo y la agenda. La búsqueda de los artículos aprobados usa las preguntas y sus alias.

| Componente | Responsabilidad |
| --- | --- |
| IA | Identifica la intención, pide datos que faltan y resume la conversación. Lee respuestas de herramientas autorizadas y redacta en el idioma del negocio. El backend valida cada acción. |
| Base de conocimiento | Preguntas frecuentes por negocio y sede con título, respuesta, fecha, responsable y estado de publicación. El dueño mantiene políticas, direcciones e instrucciones administrativas. Una búsqueda por texto y sinónimos basta para el piloto. Se puede añadir búsqueda semántica con recuperación de artículos si el volumen o el vocabulario lo justifican. |
| Agenda conectada | Consulta disponibilidad en vivo. En una reserva, el backend vuelve a validar profesional, sede, fecha y estado del cupo. Precios, anticipos y saldos se obtienen de las operaciones que ya los calculan. |
| Recordatorios | Se generan a partir de eventos de cita. La reprogramación reemplaza el recordatorio pendiente anterior y la cancelación lo invalida. El backend revisa consentimiento y vigencia de la cita antes de enviar por WhatsApp. |
| Pase a humano | «Hablar con una persona» queda visible. Se deriva también por reglas de pago, identidad, reprogramación o falta de información. La bandeja muestra el motivo, el resumen y el historial pertinente. Un agente toma el caso, mantiene el bot en pausa y decide cuándo devolverle la conversación. |
| CRM | Mantiene un contacto por identidad de WhatsApp dentro del negocio, con consentimiento, origen, conversación, responsable y seguimiento. Los estados iniciales pueden ser interesado, reserva iniciada, cita creada y seguimiento. Una cuenta verificada enlaza el contacto con la ficha existente de `Client`. |

**Ejemplo.** «¿Tienen espacio mañana para manicure y cuánto cuesta?» El bot identifica el servicio, consulta su tarifa y sus cupos, y ofrece las opciones con sede, hora local y precio aplicable. Si el usuario elige una, el piloto abre la app del negocio para finalizar. En la fase de reserva en chat, después de verificar su identidad y pedir confirmación, el bot solo anuncia que quedó reservada cuando el backend devuelve una cita. Si devuelve un anticipo pendiente, explica el importe, la vigencia del cupo y el enlace de pago cuando corresponda.

El alta actual en la app utiliza el código del día. Para una persona nueva, el bot puede orientar al registro según las reglas del negocio o enviar la solicitud a recepción. En servicios que el backend reserva solo desde recepción, la bandeja recibe directamente la solicitud.

### Qué puede consultar y cambiar

- **Público.** Catálogo, precios efectivos, duración, profesionales visibles y disponibilidad. Los artículos publicados cubren preguntas como la dirección, la forma de llegar y las reglas generales del negocio.
- **Cliente verificado.** Solo su cita, la próxima cita y las operaciones que el backend permite. Para vincular WhatsApp se propone un enlace de un solo uso, de corta vigencia, confirmado con una sesión autenticada en la app. La coincidencia del teléfono en la ficha sirve como sugerencia de contacto. La vinculación confirmada habilita el acceso.
- **Equipo.** La bandeja y los datos siguen los permisos del negocio, la sede y el profesional. Los dueños y el administrador consultan sus reportes en sus respectivos paneles autenticados.
- **Controles de IA.** La lista de herramientas es fija y los argumentos se validan en el servidor. El negocio y la identidad salen de la integración y la sesión vinculada. El acceso a la base de datos pasa por los servicios del backend. Si una consulta falla, el asistente indica que no pudo verificar el dato y ofrece otro canal o pasa a recepción.
- **Salud y privacidad.** El canal se limita a coordinación administrativa. La historia clínica, los diagnósticos, las recetas, los documentos y los datos de tarjeta quedan fuera del contexto de IA. Para clínicas, los recordatorios deben usar datos mínimos y evitar especialidades o servicios que revelen condiciones de salud. Definir retención, acceso, borrado y el tratamiento de datos con los proveedores antes del piloto clínico. [Política de WhatsApp](https://business.whatsapp.com/policy) · [Ley 1581 de Colombia](https://sedeelectronica.sic.gov.co/sites/default/files/normatividad/Ley_1581_2012.pdf) · [Normativa y criterios de Ecuador](https://www.spdp.gob.ec/docs/consultas-absueltas/2026-2/oficio-spdp-igrd-2026-585-o/)

## Conexión inicial al backend

El adaptador `src/backend.mjs` usa Node 22 o posterior y el `fetch` incorporado. Realiza dos consultas públicas de solo lectura. El catálogo devuelve la moneda y los servicios por categoría. La disponibilidad utiliza el ID de servicio, la fecha local y filtros opcionales por profesional y sede.

Con el backend de desarrollo corriendo, configura su origen y el identificador público de un negocio existente. Usa un ID del catálogo y una fecha futura del piloto.

```bash
export CHATBOT_BACKEND_URL=http://localhost:4000
export CHATBOT_TENANT_SLUG=slug-del-negocio

node src/backend.mjs catalog
node src/backend.mjs availability 12 2026-12-04
```

El adaptador exporta `createBackendClient({ baseUrl, tenantSlug })` para reutilizarlo desde la aplicación. `availability({ serviceId, date, professionalId, branchId })` recibe los IDs como cadenas. En el piloto, un resultado vacío significa que la agenda no devolvió cupos para los filtros solicitados. Un error HTTP o una respuesta inesperada se presentan como una consulta fallida.

## Cómo conectar WhatsApp

1. **Preparar una empresa piloto.** Crear o elegir una aplicación de Meta y usar su número de prueba. Para pasar a un número real, vincularlo a la cuenta de WhatsApp Business del negocio, verificar los permisos y registrar la configuración en `PUT /api/v1/tenant/integrations/whatsapp`. El endpoint existente acepta `phoneNumberId`, token de acceso, secreto de aplicación y plantillas. Los secretos se administran desde la integración. Para incorporar empresas a escala, evaluar Embedded Signup y el alta como Tech Provider de Meta. [Documentación de la plataforma](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/) · [Embedded Signup](https://www.postman.com/meta/whatsapp-business-platform/documentation/du6gzjv/embedded-signup)
2. **Recibir y responder.** Configura una URL HTTPS con el webhook del backend y su token de verificación. Suscribe la aplicación al campo `messages` de la cuenta de WhatsApp Business. El backend valida la firma y el `phone_number_id`, registra el evento pendiente antes de responder HTTP 200 y procesa la conversación fuera de la petición. [Webhooks de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview)
3. **Aplicar la ventana de atención.** Conservar la hora del último mensaje del cliente. La respuesta libre se envía dentro de las 24 horas que abre o reinicia su mensaje. Fuera de la ventana se usan plantillas aprobadas y se respeta el consentimiento aplicable. Si el equipo necesita retomar después de ese plazo, la bandeja ofrece una plantilla autorizada o registra el seguimiento pendiente. Dar al cliente una forma de desactivar los avisos desde WhatsApp. La IA se usa para atender citas y consultas del negocio. [Política de mensajería de WhatsApp](https://business.whatsapp.com/policy) · [Términos de la solución para empresas](https://www.whatsapp.com/legal/business-solution-terms/?_fsi=UlJLhmQh)
4. **Probar entrega y costos.** Registrar el ID que devuelve Meta para conciliar los estados de entrega. Medir el costo por plantilla entregada y el uso del modelo por negocio. El presupuesto mensual combina mensajería, IA e infraestructura. Las tarifas de Meta dependen del mercado del destinatario y la categoría. [Precios de WhatsApp Business Platform](https://business.whatsapp.com/products/platform-pricing)

El canal responde al identificador de usuario de Meta asociado al negocio (BSUID) cuando está disponible. El teléfono es opcional en los mensajes entrantes y queda como dato de contacto. Los recordatorios de las citas usan el teléfono y el consentimiento de la ficha del cliente. [Identificadores de usuario en WhatsApp](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids)

## Plan de implementación y verificación

| Fase | Entrega | Criterio para avanzar |
| --- | --- | --- |
| 1. Piloto de consultas | Una empresa de belleza y un número de prueba. Catálogo y agenda, preguntas frecuentes publicadas, enlace a la app para reservar y pase a recepción. Base de conocimiento con un grupo inicial de preguntas del negocio. | Precios y cupos coinciden con la app. Si faltan datos, se pide aclaración. Un evento duplicado no crea otro mensaje. Un agente puede tomar el caso y responder en el mismo canal. |
| 2. Agenda y recordatorios | Vinculación de cuenta, consulta de citas propias, reserva y cancelación con confirmación explícita. Avisos y reprogramación desde recepción. | Con dos solicitudes sobre un mismo cupo se registra una sola cita. Reintentar la misma acción no la vuelve a ejecutar. Una cancelación, reprogramación o retiro de consentimiento invalida los avisos que correspondan. |
| 3. CRM y operación | Contactos, etiquetas, asignación, seguimiento y métricas para el dueño. Estado de integración y consumo por negocio en el panel de plataforma. | En pruebas con dos empresas, ninguna puede acceder a la otra. Recepción solo atiende las sedes que le corresponden. Los permisos cambian el acceso en la bandeja y en la API. |
| 4. Expansión | Alta de más números, plantillas y equipos. En belleza, incorporar portafolio y productos públicos. En salud, habilitar solo los flujos administrativos revisados. | El negocio puede pausar las respuestas automáticas. Los fallos de Meta o del modelo conservan el historial y permiten atención humana. |

Para las operaciones que cambian citas, registrar la acción confirmada con una clave de idempotencia ligada al negocio, a la identidad y a los detalles elegidos. Guardar el resultado junto con la operación de cita para poder devolverlo si se repite la confirmación. Registrar el canal WhatsApp para auditoría y métricas y aplicar las mismas reglas de reserva en línea de la app. Para avisos con resultado incierto, conservar la referencia y revisar el estado antes de reenviar.

La prueba de salida del piloto debe cubrir identidad compartida o desactualizada, número de otra empresa, firma inválida, cupo agotado entre consulta y reserva, anticipo vencido, baja de recordatorios, agente tomando control y proveedor de IA caído. Medir conversión, ausencias y tiempo de respuesta frente al período anterior del mismo negocio.

El piloto fue probado con eventos firmados y respuestas simuladas de Meta, del backend y del modelo. Para recibir mensajes reales, el servicio necesita la configuración de Meta del negocio piloto y una URL HTTPS para el callback.
