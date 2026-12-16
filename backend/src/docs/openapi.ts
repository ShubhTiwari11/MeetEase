const bearer = [{ bearerAuth: [] }];

const errorResponse = {
  description: 'Error',
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/Error' },
    },
  },
};

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'MeetEase API',
    version: '1.0.0',
    description:
      'AI meeting assistant API: authentication, meetings, live transcription, summaries, action items, sharing, notifications, analytics and exports.',
  },
  servers: [{ url: '/api' }],
  tags: [
    { name: 'Auth' },
    { name: 'Meetings' },
    { name: 'Transcript' },
    { name: 'AI' },
    { name: 'Tasks' },
    { name: 'Sharing' },
    { name: 'Notifications' },
    { name: 'Analytics' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: {},
            },
          },
        },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
          avatar: { type: 'string' },
          role: { type: 'string', enum: ['user', 'admin'] },
        },
      },
      Meeting: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          status: {
            type: 'string',
            enum: ['scheduled', 'recording', 'processing', 'completed', 'archived'],
          },
          durationMs: { type: 'number' },
          tags: { type: 'array', items: { type: 'string' } },
          isFavourite: { type: 'boolean' },
          startedAt: { type: 'string', format: 'date-time' },
          endedAt: { type: 'string', format: 'date-time' },
          ai: { type: 'object' },
          stats: { type: 'object' },
        },
      },
      TranscriptSegment: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          speakerId: { type: 'string' },
          text: { type: 'string' },
          startTime: { type: 'number' },
          endTime: { type: 'number' },
          confidence: { type: 'number', nullable: true },
          source: { type: 'string', enum: ['mic', 'system', 'browser-speech', 'upload', 'mock'] },
        },
      },
      Task: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          status: { type: 'string', enum: ['todo', 'in_progress', 'done', 'cancelled'] },
          priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
          assigneeName: { type: 'string' },
          deadline: { type: 'string', format: 'date-time', nullable: true },
        },
      },
    },
  },
  security: bearer,
  paths: {
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Create an account',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'email', 'password'],
                properties: {
                  name: { type: 'string' },
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string', minLength: 8 },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Account created, refresh cookie set' },
          409: errorResponse,
          422: errorResponse,
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Sign in',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'Signed in' }, 401: errorResponse },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Rotate the refresh token and obtain a new access token',
        security: [],
        responses: { 200: { description: 'Token rotated' }, 401: errorResponse },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Revoke the current refresh session',
        security: [],
        responses: { 200: { description: 'Signed out' } },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Current user profile and preferences',
        responses: { 200: { description: 'Profile' }, 401: errorResponse },
      },
      patch: {
        tags: ['Auth'],
        summary: 'Update profile',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  avatar: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'Updated' }, 422: errorResponse },
      },
    },
    '/auth/me/preferences': {
      put: {
        tags: ['Auth'],
        summary: 'Update preferences (theme, notifications, auto-summary, language)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  theme: { type: 'string', enum: ['light', 'dark', 'system'] },
                  autoSummarize: { type: 'boolean' },
                  emailNotifications: { type: 'boolean' },
                  browserNotifications: { type: 'boolean' },
                  defaultLanguage: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'Updated' } },
      },
    },
    '/meetings': {
      get: {
        tags: ['Meetings'],
        summary: 'List accessible meetings',
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string' } },
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'scope', in: 'query', schema: { type: 'string', enum: ['mine', 'shared', 'all'] } },
          { name: 'favourite', in: 'query', schema: { type: 'string', enum: ['true', 'false'] } },
          { name: 'sort', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer' } },
          { name: 'limit', in: 'query', schema: { type: 'integer' } },
        ],
        responses: {
          200: {
            description: 'Meetings with pagination',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: {
                      type: 'object',
                      properties: {
                        meetings: { type: 'array', items: { $ref: '#/components/schemas/Meeting' } },
                      },
                    },
                  },
                },
              },
            },
          },
          401: errorResponse,
        },
      },
      post: {
        tags: ['Meetings'],
        summary: 'Create a meeting',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  description: { type: 'string' },
                  tags: { type: 'array', items: { type: 'string' } },
                  folderId: { type: 'string', nullable: true },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Created' }, 422: errorResponse },
      },
    },
    '/meetings/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: {
        tags: ['Meetings'],
        summary: 'Meeting detail with summary, speakers, tasks and capabilities',
        responses: { 200: { description: 'Detail' }, 404: errorResponse },
      },
      patch: {
        tags: ['Meetings'],
        summary: 'Update meeting metadata',
        responses: { 200: { description: 'Updated' }, 403: errorResponse },
      },
      delete: {
        tags: ['Meetings'],
        summary: 'Move meeting to trash (owner only)',
        responses: { 200: { description: 'Trashed' } },
      },
    },
    '/meetings/{id}/start': {
      post: {
        tags: ['Meetings'],
        summary: 'Start recording a meeting',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Recording started' }, 409: errorResponse },
      },
    },
    '/meetings/{id}/stop': {
      post: {
        tags: ['Meetings'],
        summary: 'Stop recording and queue AI processing',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  durationMs: { type: 'number' },
                  channels: { type: 'array', items: { type: 'string' } },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'Recording stopped' } },
      },
    },
    '/meetings/{id}/transcript': {
      get: {
        tags: ['Transcript'],
        summary: 'Get transcript segments and speakers',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'speakerId', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          200: {
            description: 'Transcript',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: {
                      type: 'object',
                      properties: {
                        segments: {
                          type: 'array',
                          items: { $ref: '#/components/schemas/TranscriptSegment' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/meetings/{id}/summary': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: {
        tags: ['AI'],
        summary: 'Get the latest summary and generation status',
        responses: { 200: { description: 'Summary' } },
      },
      post: {
        tags: ['AI'],
        summary: 'Queue summary generation (returns 202)',
        responses: { 202: { description: 'Queued' }, 422: errorResponse },
      },
      patch: {
        tags: ['AI'],
        summary: 'Edit generated summary fields',
        responses: { 200: { description: 'Updated' } },
      },
    },
    '/meetings/{id}/ai/chat': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      post: {
        tags: ['AI'],
        summary: 'Ask a question about the meeting transcript',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['message'],
                properties: {
                  message: { type: 'string' },
                  history: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        role: { type: 'string', enum: ['user', 'assistant'] },
                        content: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'Answer with citation segments' } },
      },
    },
    '/meetings/{id}/participants': {
      get: {
        tags: ['Sharing'],
        summary: 'List participants and pending invitations',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Participants' } },
      },
    },
    '/meetings/{id}/invitations': {
      post: {
        tags: ['Sharing'],
        summary: 'Invite a user by email or id with viewer/editor permission',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  email: { type: 'string', format: 'email' },
                  userId: { type: 'string' },
                  permission: { type: 'string', enum: ['viewer', 'editor'] },
                  expiresInDays: { type: 'integer' },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Invitation created' } },
      },
    },
    '/tasks': {
      get: {
        tags: ['Tasks'],
        summary: 'List action items assigned to or owned by the current user',
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'priority', in: 'query', schema: { type: 'string' } },
          { name: 'deadline', in: 'query', schema: { type: 'string' } },
          { name: 'q', in: 'query', schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Tasks' } },
      },
      post: {
        tags: ['Tasks'],
        summary: 'Create an action item',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['title'],
                properties: {
                  title: { type: 'string' },
                  meetingId: { type: 'string' },
                  priority: { type: 'string' },
                  assigneeName: { type: 'string' },
                  deadline: { type: 'string', format: 'date-time' },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Created' } },
      },
    },
    '/notifications': {
      get: {
        tags: ['Notifications'],
        summary: 'List notifications for the current user',
        responses: { 200: { description: 'Notifications' } },
      },
    },
    '/analytics/dashboard': {
      get: {
        tags: ['Analytics'],
        summary: 'Dashboard stats computed from real meeting and task data',
        responses: { 200: { description: 'Dashboard data' } },
      },
    },
    '/health': {
      get: {
        tags: ['Analytics'],
        summary: 'Service health and feature configuration',
        security: [],
        responses: { 200: { description: 'Health' } },
      },
    },
  },
} as const;
