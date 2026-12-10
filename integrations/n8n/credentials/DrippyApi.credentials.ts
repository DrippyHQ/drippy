import type { IAuthenticateGeneric, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

/**
 * A personal API token from Drippy (Integrations → Personal API tokens). A token works in
 * exactly one workspace, so the workspace id goes with it.
 */
export class DrippyApi implements ICredentialType {
  name = 'drippyApi';
  displayName = 'Drippy API';
  documentationUrl = 'https://github.com/DrippyHQ/drippy/blob/main/docs/api.md';
  properties: INodeProperties[] = [
    {
      displayName: 'Drippy URL',
      name: 'baseUrl',
      type: 'string',
      default: 'https://app.drippy.app',
      placeholder: 'https://drippy.example.com',
      description: 'The address you open Drippy at, without a trailing slash',
      required: true,
    },
    {
      displayName: 'Workspace ID',
      name: 'workspaceId',
      type: 'string',
      default: '',
      description: 'The id after /w/ in the address bar when you are in the workspace',
      required: true,
    },
    {
      displayName: 'API Token',
      name: 'apiToken',
      type: 'string',
      typeOptions: { password: true },
      default: '',
      description: 'Starts with drp_. Create one under Integrations in that workspace.',
      required: true,
    },
  ];

  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: { headers: { Authorization: '=Bearer {{$credentials.apiToken}}' } },
  };

  test: ICredentialTestRequest = {
    request: { baseURL: '={{$credentials.baseUrl.replace(/\\/$/, "")}}', url: '=/api/w/{{$credentials.workspaceId}}' },
  };
}
