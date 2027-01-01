import { z } from 'zod';

/** Em homologação o e-mail só pode ir para a caixa de teste, que tem este nome na rede interna. */
const TEST_MAILBOX = 'mailpit';

const configSchema = z
  .object({
    // Sem valor padrão: a proteção de homologação depende de quem instala dizer onde está.
    AMBIENTE: z.enum(['local', 'homologacao', 'producao']),
    DATABASE_URL: z.string().min(1),
    /** 32 bytes em base64. Dela saem as chaves dos dados cifrados, dos convites e das sessões. */
    MASTER_KEY: z
      .base64()
      .transform((text) => Buffer.from(text, 'base64'))
      .refine((key) => key.length === 32),
    APP_URL: z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, '')),
    SMTP_URL: z.url({ protocol: /^smtps?$/ }),
    MAIL_FROM: z.string().min(3),
    /** O antivírus. Sem resposta dele, todo arquivo enviado continua bloqueado. */
    CLAMAV_URL: z.url({ protocol: /^tcp$/ }).refine((url) => new URL(url).port !== ''),
    /** Proxies na frente do Backend. Um número maior que o real deixa forjar o endereço de quem chama. */
    TRUSTED_PROXIES: z.coerce.number().int().min(0).max(5).default(1),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  .superRefine((config, context) => {
    if (config.AMBIENTE !== 'local' && !config.APP_URL.startsWith('https:')) {
      context.addIssue({ code: 'custom', path: ['APP_URL'], message: 'exige HTTPS' });
    }
    if (config.AMBIENTE === 'homologacao' && new URL(config.SMTP_URL).hostname !== TEST_MAILBOX) {
      context.addIssue({ code: 'custom', path: ['SMTP_URL'], message: 'só a caixa de teste' });
    }
  });

export type Config = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return readEnv(configSchema, env);
}

export function readEnv<T extends z.ZodType>(schema: T, env: NodeJS.ProcessEnv): z.infer<T> {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Só os nomes: o valor pode conter senha.
    const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
    throw new Error(`Configuração ausente ou inválida: ${names.join(', ')}`);
  }
  return result.data;
}
