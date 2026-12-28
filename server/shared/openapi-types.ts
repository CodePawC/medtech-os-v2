// AUTO-GENERATED from docs/medtech-os-v2-spec-blueprint.md（仅类型形状，由 scripts/gen-openapi-types.mjs 生成）
// 不要手改；蓝图版本：2026-12-28（路径 A 定稿）
export interface components {
  schemas: {
    ErrorEnvelope: {
      success: false;
      error: {
        code: string;
        message: string;
        details?: unknown;
      };
    };
    HealthData: {
      status: "ok";
      db: "ok";
    };
    HealthResponse: {
      success: true;
      data: components["schemas"]["HealthData"];
    };
    EventsQuery: {
      lastEventId?: string;
    };
  };
}
export interface paths {
  "/api/health": {
    get: {
      responses: {
        200: {
          content: {
            "application/json": components["schemas"]["HealthResponse"];
          };
        };
        503: {
          content: {
            "application/json": components["schemas"]["ErrorEnvelope"];
          };
        };
      };
    };
  };
  "/api/v2/events": {
    get: {
      parameters: {
        query: components["schemas"]["EventsQuery"];
      };
      responses: {
        200: {
          content: {
            "text/event-stream": string;
          };
        };
      };
    };
  };
}
