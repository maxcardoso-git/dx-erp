// Gerado por npm run api. Não edite.
export interface paths {
  "/api/auth/v1/login": {
    /** Entrar */
    post: {
      requestBody: {
        content: {
          "application/json": {
            email: string;
            senha: string;
            /** @description Código do aplicativo ou de recuperação */
            codigo?: string;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              /** @enum {string} */
              status: "autenticado";
              access_token: string;
              /**
               * Format: date-time
               * @description Fim da sessão. O access_token vale 15 minutos
               */
              expira_em: string;
            } | {
              /** @enum {string} */
              status: "configurar_segundo_fator";
              token_configuracao: string;
            };
          };
        };
      };
    };
  };
  "/api/auth/v1/refresh": {
    /** Renovar a sessão. Exige o cabeçalho X-CSRF */
    post: {
      responses: {
        200: {
          content: {
            "application/json": {
              access_token: string;
              /**
               * Format: date-time
               * @description Fim da sessão. O access_token vale 15 minutos
               */
              expira_em: string;
            };
          };
        };
      };
    };
  };
  "/api/auth/v1/logout": {
    /** Sair. Exige o cabeçalho X-CSRF */
    post: {
      responses: {
        /** @description Sem conteúdo */
        204: {
        };
      };
    };
  };
  "/api/auth/v1/convites/aceitar": {
    /** Aceitar o convite e criar a senha */
    post: {
      requestBody: {
        content: {
          "application/json": {
            convite: string;
            nome: string;
            senha: string;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              email: string;
            };
          };
        };
      };
    };
  };
  "/api/auth/v1/2fa/setup": {
    /** Começar a configurar o segundo fator */
    post: {
      requestBody: {
        content: {
          "application/json": {
            /** @description Sem ele, vale a sessão aberta */
            token_configuracao?: string;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              segredo: string;
              uri: string;
            };
          };
        };
      };
    };
  };
  "/api/auth/v1/2fa/confirm": {
    /** Ativar o segundo fator e entrar */
    post: {
      requestBody: {
        content: {
          "application/json": {
            /** @description Sem ele, vale a sessão aberta */
            token_configuracao?: string;
            codigo: string;
          };
        };
      };
      responses: {
        200: {
          content: {
            "application/json": {
              codigos_recuperacao: string[];
              access_token: string;
              /**
               * Format: date-time
               * @description Fim da sessão. O access_token vale 15 minutos
               */
              expira_em: string;
            };
          };
        };
      };
    };
  };
  "/api/auth/v1/me": {
    /** Pessoa, empresa e permissões da sessão */
    get: {
      responses: {
        200: {
          content: {
            "application/json": {
              usuario: {
                /** Format: uuid */
                id: string;
                nome: string;
                email: string;
                /** @enum {string} */
                status: "CONVIDADO" | "ATIVO" | "BLOQUEADO";
                segundo_fator_ativo: boolean;
                ultimo_acesso_em: string | null;
                perfis: {
                  /** Format: uuid */
                  perfil_id: string;
                  nome: string;
                  /** @enum {string} */
                  escopo_tipo: "EMPRESA" | "CENTRO_CUSTO" | "CONTRATO" | "PROPRIO";
                  escopo_ids: string[];
                }[];
              };
              empresa: {
                /** Format: uuid */
                id: string;
                razao_social: string;
              };
              permissoes: {
                /** @enum {string} */
                permissao: "identity:usuario:read" | "identity:usuario:create" | "identity:usuario:update" | "identity:perfil:read" | "identity:perfil:admin" | "identity:sessao:admin" | "parties:parceiro:create" | "parties:cliente:read" | "parties:cliente:create" | "parties:cliente:update" | "parties:fornecedor:read" | "parties:fornecedor:create" | "parties:fornecedor:update" | "catalog:plano:read" | "catalog:plano:admin" | "catalog:taxonomia:read" | "catalog:taxonomia:admin" | "catalog:fiscal:read" | "catalog:fiscal:admin" | "approvals:alcada:read" | "approvals:alcada:admin" | "approvals:solicitacao:read" | "approvals:solicitacao:decide";
                /** @enum {string} */
                escopo_tipo: "EMPRESA" | "CENTRO_CUSTO" | "CONTRATO" | "PROPRIO";
                escopo_ids: string[];
              }[];
            };
          };
        };
      };
    };
  };
}
