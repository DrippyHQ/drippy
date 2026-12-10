import type {
  ILoadOptionsFunctions,
  INodePropertyOptions,
  INodeType,
  INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

const base = '={{$credentials.baseUrl.replace(/\\/$/, "")}}/api/w/{{$credentials.workspaceId}}';
const unwrap = (property: string) => ({ output: { postReceive: [{ type: 'rootProperty' as const, properties: { property } }] } });

/** Fields shared by Create and Update. Empty values are left out of the request. */
const taskFields = (operation: 'create' | 'update') => ({
  displayName: operation === 'create' ? 'Additional Fields' : 'Update Fields',
  name: operation === 'create' ? 'additionalFields' : 'updateFields',
  type: 'collection' as const,
  placeholder: 'Add Field',
  default: {},
  displayOptions: { show: { resource: ['task'], operation: [operation] } },
  options: [
    ...(operation === 'update'
      ? [{ displayName: 'Title', name: 'title', type: 'string' as const, default: '', routing: { send: { type: 'body' as const, property: 'title' } } }]
      : []),
    {
      displayName: 'Description',
      name: 'description',
      type: 'string' as const,
      typeOptions: { rows: 4 },
      default: '',
      description: 'Markdown. Mention someone with @[Name](user-id).',
      routing: { send: { type: 'body' as const, property: 'description' } },
    },
    {
      displayName: 'Due Date',
      name: 'dueDate',
      type: 'string' as const,
      default: '',
      placeholder: '2026-12-31',
      description: 'YYYY-MM-DD',
      routing: { send: { type: 'body' as const, property: 'dueDate' } },
    },
    {
      displayName: 'Priority',
      name: 'priority',
      type: 'options' as const,
      default: 'normal',
      options: ['urgent', 'high', 'normal', 'low'].map((p) => ({ name: p[0]!.toUpperCase() + p.slice(1), value: p })),
      routing: { send: { type: 'body' as const, property: 'priority' } },
    },
    {
      displayName: 'Status ID',
      name: 'statusId',
      type: 'string' as const,
      default: '',
      description: "One of the List's statuses",
      routing: { send: { type: 'body' as const, property: 'statusId' } },
    },
    {
      displayName: 'Assignee User IDs',
      name: 'assigneeIds',
      type: 'string' as const,
      default: '',
      description: 'Comma-separated user ids. Replaces the current assignees.',
      routing: {
        send: { type: 'body' as const, property: 'assigneeIds', value: '={{$value.split(",").map(s => s.trim()).filter(Boolean)}}' },
      },
    },
  ],
});

/**
 * Drippy actions for n8n: create, read, update and delete tasks, list a List's tasks,
 * comment, and search. Everything goes through Drippy's REST API with a personal API token,
 * so it can do exactly what the token's owner can.
 */
export class Drippy implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Drippy',
    name: 'drippy',
    icon: 'file:drippy.svg',
    group: ['transform'],
    version: 1,
    subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
    description: 'Create and update tasks and comments in Drippy',
    defaults: { name: 'Drippy' },
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    usableAsTool: true,
    credentials: [{ name: 'drippyApi', required: true }],
    requestDefaults: { baseURL: base, headers: { Accept: 'application/json', 'Content-Type': 'application/json' } },
    properties: [
      {
        displayName: 'Resource',
        name: 'resource',
        type: 'options',
        noDataExpression: true,
        options: [
          { name: 'Task', value: 'task' },
          { name: 'Comment', value: 'comment' },
          { name: 'List', value: 'list' },
        ],
        default: 'task',
      },

      // ---------------------------------------------------------------- task
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: { show: { resource: ['task'] } },
        default: 'create',
        options: [
          { name: 'Create', value: 'create', action: 'Create a task', routing: { request: { method: 'POST', url: '/tasks' }, ...unwrap('task') } },
          { name: 'Delete', value: 'delete', action: 'Delete a task', routing: { request: { method: 'DELETE', url: '=/tasks/{{$parameter.taskId}}' } } },
          { name: 'Get', value: 'get', action: 'Get a task', routing: { request: { method: 'GET', url: '=/tasks/{{$parameter.taskId}}' } } },
          {
            name: 'Get Many',
            value: 'getAll',
            action: 'Get the tasks in a list',
            routing: { request: { method: 'GET', url: '=/lists/{{$parameter.listId}}/tasks' }, ...unwrap('tasks') },
          },
          {
            name: 'Search',
            value: 'search',
            action: 'Search tasks',
            routing: { request: { method: 'GET', url: '/search', qs: { q: '={{$parameter.query}}' } }, ...unwrap('tasks') },
          },
          {
            name: 'Update',
            value: 'update',
            action: 'Update a task',
            routing: { request: { method: 'PATCH', url: '=/tasks/{{$parameter.taskId}}' }, ...unwrap('task') },
          },
        ],
      },
      {
        displayName: 'List Name or ID',
        name: 'listId',
        type: 'options',
        typeOptions: { loadOptionsMethod: 'getLists' },
        required: true,
        default: '',
        description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
        displayOptions: { show: { resource: ['task'], operation: ['create'] } },
        routing: { send: { type: 'body', property: 'listId' } },
      },
      {
        displayName: 'List Name or ID',
        name: 'listId',
        type: 'options',
        typeOptions: { loadOptionsMethod: 'getLists' },
        required: true,
        default: '',
        description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
        displayOptions: { show: { resource: ['task'], operation: ['getAll'] } },
      },
      {
        displayName: 'Title',
        name: 'title',
        type: 'string',
        required: true,
        default: '',
        displayOptions: { show: { resource: ['task'], operation: ['create'] } },
        routing: { send: { type: 'body', property: 'title' } },
      },
      {
        displayName: 'Task ID',
        name: 'taskId',
        type: 'string',
        required: true,
        default: '',
        displayOptions: { show: { resource: ['task'], operation: ['get', 'update', 'delete'] } },
      },
      {
        displayName: 'Task ID',
        name: 'taskId',
        type: 'string',
        required: true,
        default: '',
        displayOptions: { show: { resource: ['comment'], operation: ['create'] } },
      },
      {
        displayName: 'Search Words',
        name: 'query',
        type: 'string',
        required: true,
        default: '',
        description: 'Finds tasks whose title or description has all the words',
        displayOptions: { show: { resource: ['task'], operation: ['search'] } },
      },
      taskFields('create'),
      taskFields('update'),

      // ---------------------------------------------------------------- comment
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: { show: { resource: ['comment'] } },
        default: 'create',
        options: [
          {
            name: 'Create',
            value: 'create',
            action: 'Comment on a task',
            routing: { request: { method: 'POST', url: '=/tasks/{{$parameter.taskId}}/comments' }, ...unwrap('comment') },
          },
        ],
      },
      {
        displayName: 'Comment',
        name: 'body',
        type: 'string',
        typeOptions: { rows: 4 },
        required: true,
        default: '',
        description: 'Markdown. Mention someone with @[Name](user-id).',
        displayOptions: { show: { resource: ['comment'], operation: ['create'] } },
        routing: { send: { type: 'body', property: 'body' } },
      },

      // ---------------------------------------------------------------- list
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: { show: { resource: ['list'] } },
        default: 'getAll',
        options: [
          { name: 'Get Many', value: 'getAll', action: 'Get every list', routing: { request: { method: 'GET', url: '/tree' }, ...unwrap('lists') } },
        ],
      },
    ],
  };

  methods = {
    loadOptions: {
      /** Every List the token can see, named with its Space. */
      async getLists(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
        const c = await this.getCredentials<{ baseUrl: string; workspaceId: string }>('drippyApi');
        const tree = (await this.helpers.httpRequestWithAuthentication.call(this, 'drippyApi', {
          method: 'GET',
          url: `${c.baseUrl.replace(/\/$/, '')}/api/w/${c.workspaceId}/tree`,
          json: true,
        })) as { spaces: { id: string; name: string }[]; lists: { id: string; name: string; spaceId: string; archived: boolean }[] };
        const space = new Map(tree.spaces.map((s) => [s.id, s.name]));
        return tree.lists
          .filter((l) => !l.archived)
          .map((l) => ({ name: `${space.get(l.spaceId) ?? 'Shared'} / ${l.name}`, value: l.id }))
          .sort((a, b) => a.name.localeCompare(b.name));
      },
    },
  };
}
