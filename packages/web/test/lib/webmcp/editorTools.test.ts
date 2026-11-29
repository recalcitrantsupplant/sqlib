import { describe, expect, it, vi } from 'vitest';
import { editorTools } from '../../../src/lib/webmcp/editorTools';
import { PageToolError, type PageTool } from '../../../src/lib/webmcp/pageTools';

function build(overrides: Partial<Parameters<typeof editorTools>[0]> = {}) {
  let text = 'SELECT * WHERE { ?s ?p ?o }';
  let name = '';
  const save = vi.fn(async () => {});
  const tools = editorTools({
    area: 'query',
    noun: 'query',
    language: 'SPARQL',
    getText: () => text,
    setText: (value) => { text = value; },
    details: {
      getName: () => name,
      setName: (value) => { name = value; },
      getDescription: () => '',
      setDescription: () => {},
    },
    save: { start: save, canSave: () => true, needsName: () => !name },
    ...overrides,
  });
  const byName = (tool: string) => tools.find((entry) => entry.name === tool) as PageTool;
  return { tools, byName, text: () => text, name: () => name, save };
}

describe('editorTools', () => {
  it('builds only the tools the area supplies', () => {
    const { tools } = build();
    expect(tools.map((tool) => tool.name)).toEqual(['query.setText', 'query.editText', 'query.setDetails', 'query.save']);
  });

  it('replaces one exact string', async () => {
    const editor = build();
    await editor.byName('query.editText').execute({ find: '?o', replace: '?object' }, {});
    expect(editor.text()).toBe('SELECT * WHERE { ?s ?p ?object }');
  });

  it('refuses a string that is absent or occurs twice', () => {
    const editor = build();
    const edit = editor.byName('query.editText');
    expect(() => edit.execute({ find: 'ASK', replace: '' }, {})).toThrow(PageToolError);
    expect(() => edit.execute({ find: '?', replace: '' }, {})).toThrow(/more than once/);
  });

  it('asks for a name before it saves a new record', async () => {
    const editor = build();
    const save = editor.byName('query.save');
    await expect(save.execute({}, {})).rejects.toThrow(/Name the query/);
    await save.execute({ name: ' Stations ' }, {});
    expect(editor.name()).toBe('Stations');
    expect(editor.save).toHaveBeenCalledTimes(1);
  });

  it('returns the run error in place of a result', async () => {
    const editor = build({ run: { start: async () => {}, result: () => null, error: () => 'Parse error at line 1' } });
    await expect(editor.byName('query.run').execute({}, {})).resolves.toEqual({ error: 'Parse error at line 1' });
  });

  it('refuses a run the screen blocks', async () => {
    const editor = build({ run: { start: async () => {}, result: () => null, disabledReason: () => 'Choose a backend' } });
    await expect(editor.byName('query.run').execute({}, {})).rejects.toThrow('Choose a backend');
  });
});
