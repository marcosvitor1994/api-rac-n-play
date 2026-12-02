const { getPool } = require('../config/database');
const createPostgresSource = require('../services/postgresSource');
const createFirestoreSource = require('../services/firestoreSource');

/**
 * Registro de eventos suportados pela API
 *
 * Cada evento define seu nome de exibição, a fonte de dados e os aliases
 * aceitos no parâmetro ?event= (ou no header X-Event).
 *
 * source: 'postgres' -> usa o pool correspondente em config/database.js
 *         'firestore' -> usa o Firebase Admin em config/firebase.js
 *
 * schema:  schema padrão do evento (omitido = 'public')
 * schemas: schemas extras do mesmo evento, acessados com ?schema=<nome>.
 *          Cada um aponta para um pool (chave do getPool) e um schema real.
 *          Só os schemas listados aqui são aceitos — o parâmetro nunca vai
 *          direto para o SQL.
 */
const EVENTS = {
  recnplay: {
    name: "Rec'n'Play",
    source: 'postgres',
    aliases: ['rec-n-play', 'rec_n_play', 'recnplay']
  },
  global: {
    name: 'Global Citizen Festival Amazônia',
    source: 'postgres',
    aliases: ['globalcitizen', 'global-citizen', 'global_citizen']
  },
  cop: {
    name: 'COP',
    source: 'postgres',
    aliases: []
  },
  sest: {
    name: 'SEST SENAT COP 30',
    source: 'postgres',
    aliases: ['sestsenat', 'sest-senat', 'sest_senat']
  },
  southsummit: {
    name: 'South Summit',
    source: 'postgres',
    aliases: ['south-summit', 'south_summit']
  },
  rio2c: {
    name: 'Rio2C',
    source: 'postgres',
    aliases: ['rio-2c', 'rio_2c']
  },
  mulheres: {
    name: 'Wiki Delas',
    source: 'postgres',
    aliases: ['mulher', 'wikidelas', 'wiki-delas', 'wiki_delas']
  },
  pesquisa: {
    name: 'Pesquisa',
    source: 'postgres',
    // Supabase: os dados ficam na view bi.dados_respostas_pesquisas,
    // e não no schema public
    schema: 'bi',
    aliases: ['pesquisas', 'satisfacao']
  },
  missoes: {
    name: 'Missões',
    source: 'postgres',
    aliases: ['missao']
  },
  // Eventos da CCXP levam o cliente no nome (ccxp_<cliente>), pois pode
  // haver mais de um cliente no mesmo evento. 'sebrae' sozinho já é alias
  // da Jornada Empreendedora.
  ccxp_sebrae: {
    name: 'CCXP Sebrae',
    source: 'postgres',
    aliases: ['ccxp-sebrae', 'ccxpsebrae'],
    schemas: {
      // Dados do orquestrador (vídeos, sessões de ativação, paper toys...)
      // ?event=ccxp_sebrae&schema=orquestrador
      orquestrador: { pool: 'ccxp_sebrae_videos', schema: 'orquestrador' }
    }
  },
  jornada: {
    name: 'Jornada Empreendedora',
    source: 'firestore',
    aliases: [
      'jornadaempreendedora', 'jornada-empreendedora', 'jornada_empreendedora',
      'sebrae'
    ]
  }
};

const EVENT_KEYS = Object.keys(EVENTS);

// Índice alias -> chave canônica, montado uma única vez
const ALIAS_INDEX = EVENT_KEYS.reduce((index, key) => {
  index[key] = key;
  for (const alias of EVENTS[key].aliases) {
    index[alias] = key;
  }
  return index;
}, {});

// Instância única da fonte Firestore (o Admin SDK é inicializado sob demanda)
const firestoreSource = createFirestoreSource();

/**
 * Schemas aceitos em ?schema= para um evento Postgres: o padrão + os extras
 */
const getAvailableSchemas = (eventKey) => [
  EVENTS[eventKey].schema || 'public',
  ...Object.keys(EVENTS[eventKey].schemas || {})
];

/**
 * Resolve qual pool e schema atendem a requisição.
 * Retorna null se o schema pedido não estiver declarado para o evento.
 */
const resolvePostgresTarget = (eventKey, requestedSchema) => {
  const defaultTarget = {
    poolKey: eventKey,
    schema: EVENTS[eventKey].schema || 'public'
  };

  if (!requestedSchema || requestedSchema === defaultTarget.schema) {
    return defaultTarget;
  }

  const extra = (EVENTS[eventKey].schemas || {})[requestedSchema];
  if (!extra) return null;

  return { poolKey: extra.pool, schema: extra.schema };
};

/**
 * Middleware para identificar qual evento/base de dados deve ser utilizado
 * Verifica o query parameter 'event' ou header 'X-Event'
 *
 * Valores aceitos (ver EVENTS acima):
 * - 'recnplay' -> Rec'n'Play (padrão)
 * - 'global' ou 'globalcitizen' -> Global Citizen Festival Amazônia
 * - 'cop' -> COP
 * - 'sest' ou 'sestsenat' -> SEST SENAT COP 30
 * - 'southsummit' ou 'south-summit' -> South Summit
 * - 'rio2c' -> Rio2C
 * - 'mulheres' ou 'wikidelas' -> Wiki Delas
 * - 'pesquisa' ou 'satisfacao' -> Pesquisa (Supabase, schema 'bi')
 * - 'missoes' ou 'missao' -> Missões
 * - 'ccxp_sebrae' ou 'ccxp-sebrae' -> CCXP Sebrae
 *     + &schema=orquestrador -> dados do orquestrador
 * - 'jornada' ou 'jornada-empreendedora' -> Jornada Empreendedora (Firebase)
 *
 * Eventos Postgres também aceitam ?schema= com um dos schemas declarados no
 * evento (ver `schemas` em EVENTS). Eventos Firestore ignoram o parâmetro.
 */
const eventSelector = (req, res, next) => {
  // Verifica query parameter primeiro, depois header
  const received = req.query.event || req.headers['x-event'];

  // Normaliza o valor para lowercase
  const normalized = (received || 'recnplay').toLowerCase().trim();

  // Resolve aliases para a chave canônica do evento
  const event = ALIAS_INDEX[normalized];

  // Valida o evento
  if (!event) {
    return res.status(400).json({
      success: false,
      message: `Evento inválido. Use ${EVENT_KEYS.map((k) => `"${k}"`).join(', ')}`,
      receivedEvent: received
    });
  }

  // Adiciona o evento e a fonte de dados ao objeto request
  req.event = event;
  req.eventName = EVENTS[event].name;

  if (EVENTS[event].source === 'firestore') {
    req.dataSource = firestoreSource;
  } else {
    const requestedSchema = req.query.schema
      ? String(req.query.schema).toLowerCase().trim()
      : null;

    const target = resolvePostgresTarget(event, requestedSchema);

    if (!target) {
      const available = getAvailableSchemas(event);
      return res.status(400).json({
        success: false,
        message: `Schema inválido para o evento ${req.eventName}. Use ${available.map((s) => `"${s}"`).join(', ')}`,
        receivedSchema: req.query.schema
      });
    }

    req.dataSource = createPostgresSource(getPool(target.poolKey), target.schema);
    // Mantém retrocompatibilidade para eventos em Postgres
    req.dbPool = getPool(target.poolKey);
  }

  // Log para debug
  const schemaInfo = req.dataSource.schema ? ` [schema ${req.dataSource.schema}]` : '';
  console.log(`📊 Requisição para evento: ${req.eventName} (${event})${schemaInfo}`);

  next();
};

module.exports = eventSelector;
module.exports.EVENTS = EVENTS;
module.exports.getAvailableSchemas = getAvailableSchemas;
