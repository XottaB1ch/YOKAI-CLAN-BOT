const { Client, ApplicationCommandTypes, ApplicationCommandOptionTypes, Permissions } = require('oceanic.js');
const fs = require('fs');
const path = require('path');

// Встроенный загрузчик .env (работает на любой версии Node.js и очищает BOM от Блокнота)
const ENV_PATH = path.join(__dirname, 'env.config');
if (fs.existsSync(ENV_PATH)) {
  const envRaw = fs.readFileSync(ENV_PATH, 'utf8').replace(/^\uFEFF/, '');
  for (const line of envRaw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex > 0) {
      const key = trimmed.slice(0, eqIndex).trim();
      const val = trimmed.slice(eqIndex + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

const BOT_TOKEN = process.env.BOT_TOKEN;

const DEFAULT_CONFIG = {
  webhookUrl: process.env.WEBHOOK_URL || '',
  messageId: process.env.MESSAGE_ID || '',
};

const REGIONS = [
  { name: 'EU', value: 'EU' },
  { name: 'SEA', value: 'SEA' },
];

const DEFAULTS = {
  rg: 'REGION',
  id: 'XXXX',
  base: 'НЕ УКАЗАНА',
  officer: 'SOME_USER',
};

if (!BOT_TOKEN) {
  console.error('Ошибка: не найден BOT_TOKEN в файле .env');
  process.exit(1);
}

const CONFIG_PATH = path.join(__dirname, 'config.json');

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
      return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
    }
  } catch (err) {
    console.error('Ошибка чтения config.json:', err);
  }
  saveConfig(DEFAULT_CONFIG);
  return { ...DEFAULT_CONFIG };
}

function saveConfig(newConfig) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(newConfig, null, 2), 'utf8');
    const envContent = [
      `BOT_TOKEN=${BOT_TOKEN}`,
      `WEBHOOK_URL=${newConfig.webhookUrl}`,
      `MESSAGE_ID=${newConfig.messageId}`,
    ].join('\n');
    fs.writeFileSync(ENV_PATH, envContent, 'utf8');
  } catch (err) {
    console.error('Ошибка сохранения конфигурации:', err);
  }
}

let config = loadConfig();

const client = new Client({
  auth: `Bot ${BOT_TOKEN}`,
  gateway: {
    intents: ['GUILDS'],
  },
});

async function fetchCurrentState() {
  if (!config.webhookUrl || !config.messageId) {
    throw new Error('Не заданы ссылка на вебхук или ID сообщения. Используйте /set_webhook и /set_msg_id.');
  }

  const response = await fetch(`${config.webhookUrl}/messages/${config.messageId}`);
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Не удалось прочитать сообщение (Код ${response.status}): ${errText.slice(0, 500)}`);
  }

  const data = await response.json();
  const desc = data.embeds?.[0]?.description || '';

  const serverMatch = desc.match(/СЕРВЕР:\s*\*\*(.+?)-(.+?)\*\*/);
  const baseMatch = desc.match(/Клановая територия:\s*\*\*(.+?)\*\*/);
  const officerMatch = desc.match(/По поводу закупов писать:\s*(.+)/);

  return {
    rg: serverMatch ? serverMatch[1] : DEFAULTS.rg,
    id: serverMatch ? serverMatch[2] : DEFAULTS.id,
    base: baseMatch ? baseMatch[1] : DEFAULTS.base,
    officer: officerMatch ? officerMatch[1].trim() : DEFAULTS.officer,
  };
}

async function sendWebhookUpdate(descriptionText) {
  if (!config.webhookUrl || !config.messageId) {
    throw new Error('Не заданы ссылка на вебхук или ID сообщения. Используйте /set_webhook и /set_msg_id.');
  }

  const payload = {
    embeds: [{ title: 'ОСНОВНАЯ ИНФОРМАЦИЯ', description: descriptionText }],
    allowed_mentions: { parse: [] },
  };

  const response = await fetch(`${config.webhookUrl}/messages/${config.messageId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Ошибка обновления (Код ${response.status}): ${errText.slice(0, 1000)}`);
  }
}

function buildDescription(state) {
  return [
    `СЕРВЕР: **${state.rg}-${state.id}**`,
    `Клановая територия: **${state.base}**`,
    `По поводу закупов писать: ${state.officer}`,
  ].join('\n');
}

client.once('ready', async () => {
  console.log(`Бот ${client.user.tag} запущен!`);

  try {
    await client.application.bulkEditGlobalCommands([
      {
        name: 'updateinfo',
        description: 'Частично или полностью обновить информацию о сервере и клане',
        type: ApplicationCommandTypes.CHAT_INPUT,
        defaultMemberPermissions: String(Permissions.ADMINISTRATOR),
        options: [
          {
            name: 'server_rg',
            description: 'Регион сервера (оставьте пустым, чтобы не менять)',
            type: ApplicationCommandOptionTypes.STRING,
            required: false,
            choices: REGIONS,
          },
          {
            name: 'server_id',
            description: 'Номер сервера (оставьте пустым, чтобы не менять)',
            type: ApplicationCommandOptionTypes.INTEGER,
            required: false,
          },
          {
            name: 'clan_base',
            description: 'Клановая территория (оставьте пустым, чтобы не менять)',
            type: ApplicationCommandOptionTypes.STRING,
            required: false,
          },
          {
            name: 'supply_officer',
            description: 'Ответственный за закупы (оставьте пустым, чтобы не менять)',
            type: ApplicationCommandOptionTypes.USER,
            required: false,
          },
        ],
      },
      {
        name: 'clearinfo',
        description: 'Заменить текст карточки на "Скоро тут появится информация"',
        type: ApplicationCommandTypes.CHAT_INPUT,
        defaultMemberPermissions: String(Permissions.ADMINISTRATOR),
      },
      {
        name: 'clearattr',
        description: 'Сбросить выбранные поля на значения-заглушки',
        type: ApplicationCommandTypes.CHAT_INPUT,
        defaultMemberPermissions: String(Permissions.ADMINISTRATOR),
        options: [
          {
            name: 'server_rg',
            description: 'Сбросить регион на REGION?',
            type: ApplicationCommandOptionTypes.BOOLEAN,
            required: false,
          },
          {
            name: 'server_id',
            description: 'Сбросить номер сервера на XXXX?',
            type: ApplicationCommandOptionTypes.BOOLEAN,
            required: false,
          },
          {
            name: 'clan_base',
            description: 'Сбросить клановую территорию?',
            type: ApplicationCommandOptionTypes.BOOLEAN,
            required: false,
          },
          {
            name: 'supply_officer',
            description: 'Сбросить ответственного на SOME_USER?',
            type: ApplicationCommandOptionTypes.BOOLEAN,
            required: false,
          },
        ],
      },
      {
        name: 'set_webhook',
        description: 'Установить новую ссылку на вебхук',
        type: ApplicationCommandTypes.CHAT_INPUT,
        defaultMemberPermissions: String(Permissions.ADMINISTRATOR),
        options: [
          {
            name: 'url',
            description: 'Полная ссылка на вебхук из настроек канала Discord',
            type: ApplicationCommandOptionTypes.STRING,
            required: true,
          },
        ],
      },
      {
        name: 'set_msg_id',
        description: 'Установить новый ID сообщения для редактирования',
        type: ApplicationCommandTypes.CHAT_INPUT,
        defaultMemberPermissions: String(Permissions.ADMINISTRATOR),
        options: [
          {
            name: 'message_id',
            description: 'ID сообщения (ПКМ по сообщению -> Копировать ID сообщения)',
            type: ApplicationCommandOptionTypes.STRING,
            required: true,
          },
        ],
      },
    ]);
    console.log('Все 5 команд успешно зарегистрированы!');
  } catch (err) {
    console.error('Ошибка регистрации команд:', err);
  }
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isCommandInteraction()) return;

  const cmd = interaction.data.name;
  const allowedCmds = ['updateinfo', 'clearinfo', 'clearattr', 'set_webhook', 'set_msg_id'];
  if (!allowedCmds.includes(cmd)) return;

  await interaction.defer(64);

  try {
    if (cmd === 'set_webhook') {
      const url = interaction.data.options.getString('url', true).trim();
      if (!url.startsWith('https://discord.com') && !url.startsWith('https://discordapp.com')) {
        await interaction.createFollowup({
          content: '❌ Некорректная ссылка. Она должна начинаться с `https://discord.com`',
          flags: 64,
        });
        return;
      }

      config.webhookUrl = url;
      saveConfig(config);

      await interaction.createFollowup({
        content: '✅ Ссылка на вебхук успешно обновлена и сохранена!',
        flags: 64,
      });
      return;
    }

    if (cmd === 'set_msg_id') {
      const msgId = interaction.data.options.getString('message_id', true).trim();
      if (!/^\d+$/.test(msgId)) {
        await interaction.createFollowup({
          content: '❌ ID сообщения должен состоять только из цифр.',
          flags: 64,
        });
        return;
      }

      config.messageId = msgId;
      saveConfig(config);

      await interaction.createFollowup({
        content: `✅ ID сообщения успешно обновлён на \`${msgId}\` и сохранён!`,
        flags: 64,
      });
      return;
    }

    if (cmd === 'clearinfo') {
      await sendWebhookUpdate('Скоро тут появится информация');
      await interaction.createFollowup({
        content: '✅ Карточка очищена: установлено сообщение **«Скоро тут появится информация»**.',
        flags: 64,
      });
      return;
    }

    const state = await fetchCurrentState();

    if (cmd === 'updateinfo') {
      const serverRg = interaction.data.options.getString('server_rg', false);
      const serverId = interaction.data.options.getInteger('server_id', false);
      const clanBase = interaction.data.options.getString('clan_base', false);
      const supplyOfficer = interaction.data.options.getUser('supply_officer', false);

      if (!serverRg && serverId === undefined && !clanBase && !supplyOfficer) {
        await interaction.createFollowup({
          content: '⚠️ Вы не указали ни одного параметра для обновления.',
          flags: 64,
        });
        return;
      }

      if (serverRg) state.rg = serverRg;
      if (serverId !== undefined) state.id = String(serverId);
      if (clanBase) state.base = clanBase;
      if (supplyOfficer) state.officer = `<@${supplyOfficer.id}>`;

      await sendWebhookUpdate(buildDescription(state));

      await interaction.createFollowup({
        content:
          `✅ Карточка обновлена!\n` +
          `**Сервер:** ${state.rg}-${state.id}\n` +
          `**База:** ${state.base}\n` +
          `**Ответственный:** ${state.officer}`,
        flags: 64,
      });
      return;
    }

    if (cmd === 'clearattr') {
      const clearRg = interaction.data.options.getBoolean('server_rg', false);
      const clearId = interaction.data.options.getBoolean('server_id', false);
      const clearBase = interaction.data.options.getBoolean('clan_base', false);
      const clearOfficer = interaction.data.options.getBoolean('supply_officer', false);

      if (!clearRg && !clearId && !clearBase && !clearOfficer) {
        await interaction.createFollowup({
          content: '⚠️ Выберите хотя бы одно поле (True), которое нужно сбросить.',
          flags: 64,
        });
        return;
      }

      if (clearRg) state.rg = DEFAULTS.rg;
      if (clearId) state.id = DEFAULTS.id;
      if (clearBase) state.base = DEFAULTS.base;
      if (clearOfficer) state.officer = DEFAULTS.officer;

      await sendWebhookUpdate(buildDescription(state));

      await interaction.createFollowup({
        content:
          `✅ Выбранные атрибуты очищены!\n` +
          `**Сервер:** ${state.rg}-${state.id}\n` +
          `**База:** ${state.base}\n` +
          `**Ответственный:** ${state.officer}`,
        flags: 64,
      });
    }
  } catch (err) {
    console.error('Ошибка выполнения команды:', err);
    await interaction.createFollowup({
      content: `❌ ${String(err.message || err).slice(0, 1500)}`,
      flags: 64,
    });
  }
});

client.connect();