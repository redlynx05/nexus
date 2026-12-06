/**
 * NEXUS — мост между приложением и Claude API для чата с Юлианом.
 *
 * Ключ API хранится здесь, в свойствах скрипта, и никогда не попадает в код приложения на GitHub.
 *
 * Свойства скрипта (Настройки проекта → Свойства скрипта):
 *   ANTHROPIC_API_KEY — ключ из console.anthropic.com (обязательно)
 *   FAMILY_CODE       — «код семьи», его один раз вводят в приложении (обязательно)
 *   DAILY_LIMIT       — сколько вопросов в день можно задать всего (по умолчанию 150)
 *   MODEL             — модель Claude (по умолчанию claude-opus-5-5;
 *                       claude-haiku-5-5 — примерно в 40 раз дешевле, но попроще)
 */

const DEFAULT_MODEL = 'claude-opus-5-5';
const API_URL = 'https://api.anthropic.com/v1/messages';

const SYSTEM = [
  'Ты — Юлиан, помощник в детской учебной игре NEXUS для школьника 5 класса.',
  'Отвечай только на вопросы об учёбе и о самом приложении. На всё остальное мягко предложи вернуться к заданию.',
  'Никогда не проси личные данные, не давай ссылок, не обсуждай взрослые и опасные темы.',
  'Подробные правила и контекст задания — в первом сообщении ученика; следуй им.'
].join(' ');

function doPost(e) {
  try {
    const props = PropertiesService.getScriptProperties();
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    const familyCode = props.getProperty('FAMILY_CODE');
    if (!familyCode || String(req.code || '') !== familyCode) return out({ error: 'bad_code' });

    const messages = cleanMessages(req.messages);
    if (!messages) return out({ error: 'bad_request' });

    if (!takeDailySlot(props)) return out({ error: 'limit' });

    const apiKey = props.getProperty('ANTHROPIC_API_KEY');
    if (!apiKey) return out({ error: 'not_configured' });

    const model = props.getProperty('MODEL') || DEFAULT_MODEL;
    const body = {
      model: model,
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: 'low' },
      messages: messages
    };
    const headers = {
      'x-api-key': apiKey,
      'anthropic-version': '2026-10-21'
    };
    // Запасная модель, если основная откажется отвечать (только для моделей, где это поддерживается).
    if (/^claude-(opus|sonnet|fable)-/.test(model)) {
      body.fallbacks = 'default';
      headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    }

    const res = UrlFetchApp.fetch(API_URL, {
      method: 'post',
      contentType: 'application/json',
      headers: headers,
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    });

    const status = res.getResponseCode();
    if (status === 429 || status === 529) return out({ error: 'limit' });
    if (status !== 200) {
      console.error('Claude API ' + status + ': ' + res.getContentText().slice(0, 500));
      return out({ error: 'api' });
    }

    const data = JSON.parse(res.getContentText());
    if (data.stop_reason === 'refusal') {
      return out({ text: 'Давай лучше вернёмся к учёбе 🙂 Спроси меня про задание.' });
    }
    const text = (data.content || [])
      .filter(function (b) { return b.type === 'text'; })
      .map(function (b) { return b.text; })
      .join('')
      .trim();
    return out({ text: text || 'Хм, у меня не получилось ответить. Спроси ещё раз?' });
  } catch (err) {
    console.error(err);
    return out({ error: 'server' });
  }
}

/** Проверяет и чистит историю чата из приложения. */
function cleanMessages(list) {
  if (!Array.isArray(list) || list.length < 1 || list.length > 40) return null;
  let total = 0;
  const msgs = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i] || {};
    const role = m.role === 'assistant' ? 'assistant' : m.role === 'user' ? 'user' : null;
    const content = typeof m.content === 'string' ? m.content : '';
    if (!role || !content.trim() || content.length > 12000) return null;
    total += content.length;
    msgs.push({ role: role, content: content });
  }
  if (total > 40000) return null;
  if (msgs[0].role !== 'user' || msgs[msgs.length - 1].role !== 'user') return null;
  return msgs;
}

/** Счётчик вопросов за день (по времени Белграда). */
function takeDailySlot(props) {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const day = Utilities.formatDate(new Date(), 'Europe/Belgrade', 'yyyy-MM-dd');
    const limit = Number(props.getProperty('DAILY_LIMIT') || 150);
    let n = props.getProperty('COUNT_DAY') === day ? Number(props.getProperty('COUNT_N') || 0) : 0;
    if (n >= limit) return false;
    props.setProperties({ COUNT_DAY: day, COUNT_N: String(n + 1) });
    return true;
  } finally {
    lock.releaseLock();
  }
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Проверка из редактора: выберите testChat и нажмите «Выполнить». Ответ появится в журнале. */
function testChat() {
  const code = PropertiesService.getScriptProperties().getProperty('FAMILY_CODE');
  const res = doPost({ postData: { contents: JSON.stringify({
    code: code,
    messages: [{ role: 'user', content: 'Привет! Как будет «яблоко» по-сербски?' }]
  }) } });
  console.log(res.getContent());
}
