const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";

export function exampleRequest({ api, lang, base, model, effort }) {
  const responses = api === 'responses';
  const messages = [{ role: 'user', content: 'Hello!' }];
  const body = {
    model,
    ...(responses ? { input: 'Hello!', store: false } : { messages }),
    ...(effort ? (responses ? { reasoning: { effort } } : { reasoning_effort: effort }) : {}),
  };
  const json = JSON.stringify(body, null, 2);
  const method = responses ? 'responses' : 'chat.completions';
  const text = responses ? 'output_text' : 'choices[0].message.content';
  const url = base + '/' + api;
  switch (lang) {
    case 'Python': {
      const args = Object.entries(body)
        .map(([k, v]) => '    ' + k + '=' + (v === false ? 'False' : JSON.stringify(v)))
        .join(',\n');
      return (
        'import os\nfrom openai import OpenAI\n\nclient = OpenAI(\n    base_url=' +
        JSON.stringify(base) +
        ',\n    api_key=os.environ["PROMPTPORT_KEY"]\n)\nreply = client.' +
        method +
        '.create(\n' +
        args +
        '\n)\nprint(reply.' +
        text +
        ')'
      );
    }
    case 'JavaScript':
      return (
        'import OpenAI from "openai";\n\nconst client = new OpenAI({\n  baseURL: ' +
        JSON.stringify(base) +
        ',\n  apiKey: process.env.PROMPTPORT_KEY\n});\nconst reply = await client.' +
        method +
        '.create(' +
        json +
        ');\nconsole.log(reply.' +
        text +
        ');'
      );
    case 'cURL':
      return (
        'curl ' +
        quote(url) +
        ' \\\n  -H "Authorization: Bearer $PROMPTPORT_KEY" \\\n  -H "Content-Type: application/json" \\\n  --data ' +
        quote(json)
      );
    default:
      return json;
  }
}
