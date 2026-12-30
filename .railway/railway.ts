import { defineRailway, postgres, project, service, volume } from 'railway/iac'

export default defineRailway(() => {
  const db = postgres('postgres')
  const files = volume('api-files', { region: 'asia-southeast1-eqsg3a', sizeMB: 5000 })

  const api = service('api', {
    build: { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile' },
    preDeploy: 'node src/migrate.ts',
    healthcheck: '/api/health',
    healthcheckTimeout: 120,
    replicas: 1,
    volumeMounts: { '/data': files },
    deploy: {
      restartPolicyType: 'ON_FAILURE',
      restartPolicyMaxRetries: 10,
      drainingSeconds: 30,
      preDeployTimeoutSeconds: 300,
    },
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      SITE_ORIGIN: 'https://legan.app',
      TASK_ORIGIN: 'https://task.legan.app',
      FACTORY_ORIGIN: 'https://factory.legan.app',
      HOST: '0.0.0.0',
      FILES_DIR: '/data/files',
      LOG_LEVEL: 'info',
      DECK_ENGINE: 'on',
      ROUTER: 'on',
      RAILWAY_RUN_UID: '0',
    },
  })

  return project('legan', {
    id: '47929477-d4e1-42a9-98ef-73442ccab8e7',
    environments: ['production'],
    variables: {
      ignore: [
        'api/EDGE_SECRET',
        'api/LEGAN_VERSION',
        'api/RESEND_API_KEY',
        'api/TASK_RESEND_API_KEY',
        'api/MAIL_FROM',
        'api/S3_*',
        'api/CHANNELS_EMAIL_SECRET',
        'api/CHANNELS_TOKEN_KEY',
        'api/CHANNELS_WORK_PER_HOUR',
        'api/CHANNELS_CHAT_TURNS_PER_HOUR',
        'api/BOT_THREAD',
        'api/BOT_THREAD_ACCOUNTS',
        'api/BOT_NOTICES',
        'api/TELEGRAM_BUTTONS',
        'api/TASK_EMAIL_DOMAIN',
        'api/TASK_EMAIL_FROM',
        'api/FACTORY_BUILDERS',
        'api/FACTORY_LIMIT_HOLD',
        'api/WINDOWS_TRIES',
        'api/DECKS_WORKING',
        'api/DECKS_AWAKE',
        'api/DECK_MEMORY_MB',
        'api/DECKS_TOGETHER_MB',
        'api/HUB',
        'api/HUB_ACCOUNTS',
        'api/OWN_SOURCES',
        'api/OWN_SOURCES_ACCOUNTS',
        'api/CODEX_OUTSIDE_TEXT',
        'api/CODEX_OUTSIDE_TEXT_ACCOUNTS',
        'api/GROK_BUILD',
        'api/GROK_BUILD_ACCOUNTS',
        'api/GROK_BUILD_OPENS',
        'api/RUNNER_HOST',
        'api/RUNNER_HOST_TOLD',
        'api/MCP',
        'api/MCP_ACCOUNTS',
        'api/MCP_HOST',
        'api/SUBAGENTS',
        'api/SUBAGENTS_ACCOUNTS',
        'api/BACKEND_ORIGIN',
        'api/LEGAN_LOOPBACK_PROXIES',
      ],
    },
    resources: [db, files, api],
  })
})
