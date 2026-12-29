import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyCandidate,
  fetchWithBackoff,
  officialUrl,
  parseHtmlCandidates,
  parseRssCandidates,
  parseSitemapCandidates,
  readRobots,
  robotsAllowsPath,
  validatedItems,
} from './official-feed-core.mjs';

test('robots keeps access denials and rejects foreign redirects even on 404', async () => {
  const host = 'portal.edu.br';
  const result = (status, origin = 'https://' + host) =>
    Object.defineProperty(new Response('Disallow: /', { status }), 'url', {
      value: origin + '/robots.txt',
    });
  assert.equal(await readRobots(result(200), host), 'Disallow: /');
  assert.equal(await readRobots(result(404), host), '');
  await assert.rejects(readRobots(result(403), host), /ROBOTS_HTTP_403/);
  await assert.rejects(readRobots(result(404, 'https://example.org'), host), /ROBOTS_REDIRECT/);
  await assert.rejects(readRobots(result(200, 'http://' + host), host), /ROBOTS_REDIRECT/);
});

const source = {
  institutionId: 550,
  acronym: 'UEPB',
  state: 'PB',
  url: 'https://uepb.edu.br/',
};

test('keeps undergraduate selection pages and editais with distinct labels', () => {
  assert.deepEqual(
    classifyCandidate(
      'Edital 014/2026 - Ingresso de graduados',
      'https://uepb.edu.br/prograd/edital-014-2026/',
      2026,
    ),
    { category: 'Ingresso de graduados', pageKind: 'edital' },
  );
  assert.deepEqual(
    classifyCandidate('Transferência externa', 'https://uepb.edu.br/prograd/transferencia/', 2026),
    { category: 'Transferência', pageKind: 'selection_page' },
  );
  assert.equal(
    classifyCandidate('Vagas remanescentes de graduação 2026', 'https://uepb.edu.br/vagas/', 2026)
      ?.category,
    'Processo Seletivo Especial',
  );
  for (const title of [
    'Reocupação de vagas residuais de graduação',
    'Mobilidade acadêmica para vagas ociosas de graduação 2027',
    'Processo seletivo especial para cursos superiores',
  ]) {
    assert.equal(
      classifyCandidate(title, 'https://uepb.edu.br/processos/', 2026)?.category,
      'Processo Seletivo Especial',
    );
  }
});

test('rejects related news that is not an undergraduate admission opportunity', () => {
  for (const title of [
    'UEA abre vagas remanescentes para curso pré-vestibular 2026',
    'Vagas remanescentes no Dinter em Saúde 2026',
    'Cursos livres de idiomas abrem vagas remanescentes 2026',
    'Vagas remanescentes do Auxílio Inclusão Digital',
    'Vagas remanescentes do Programa Moradia Universitária',
    'Vagas remanescentes em cursos regulares de língua inglesa',
    'Programa de mobilidade acadêmica internacional',
    'Vagas remanescentes de regime de trabalho',
    'Seleção de projetos para vagas remanescentes',
    'Vagas remanescentes para estagiários',
    'Vagas remanescentes em curso de idioma 2026',
    'Edital de vagas remanescentes para cursos técnicos 2026',
    'Convocação de aprovados em transferência externa 2026',
    'Cadastramento de aprovados em transferência externa 2026',
    'Portador de Diploma homologa inscrições 2026',
    'Resultado da seleção de transferência externa 2026',
    'SiSU: vagas remanescentes 2026',
    'Edital 2025 para ingresso de graduados',
  ]) {
    assert.equal(classifyCandidate(title, 'https://uepb.edu.br/noticia/', 2026), null, title);
  }
});

test('only emits links on the observed official host', () => {
  assert.equal(
    officialUrl('https://uepb.edu.br/edital/?utm_source=x', source.url),
    'https://uepb.edu.br/edital/',
  );
  assert.equal(officialUrl('https://uepb.edu.br.evil.test/edital/', source.url), null);
  assert.equal(officialUrl('https://evil.test/edital/', source.url), null);
  assert.equal(officialUrl('http://uepb.edu.br/edital/', source.url), null);
  assert.equal(officialUrl('https://user:password@uepb.edu.br/edital/', source.url), null);
});

test('extracts candidates from official HTML, RSS and sitemap data', () => {
  const html = '<a href="/edital-transferencia-2026">Edital 2026 transferência externa</a>';
  const rss =
    '<rss><channel><item><title>Ingresso de graduados 2026</title><link>https://uepb.edu.br/graduados/</link></item></channel></rss>';
  const sitemap =
    '<urlset><url><loc>https://uepb.edu.br/vagas-remanescentes-2026/</loc></url></urlset>';
  const candidates = [
    ...parseHtmlCandidates(html, source.url),
    ...parseRssCandidates(rss, source.url),
    ...parseSitemapCandidates(sitemap, source.url),
  ];
  assert.equal(candidates.length, 3);
  assert.equal(validatedItems(candidates, source, '2026-11-16T00:00:00.000Z').length, 3);
});

test('respects robots agent groups, wildcard paths and explicit allows', () => {
  const robots = [
    'User-agent: *',
    'Disallow: /private*',
    'Allow: /private/public$',
    '',
    'User-agent: AlemDoSiSU-OfficialFeed',
    'Disallow: /blocked*',
    'Allow: /blocked/open$',
  ].join('\n');
  assert.equal(robotsAllowsPath(robots, '/private/data'), true);
  assert.equal(robotsAllowsPath(robots, '/blocked/data'), false);
  assert.equal(robotsAllowsPath(robots, '/blocked/open'), true);
  assert.equal(robotsAllowsPath(robots, '/blocked/open/more'), false);
  assert.equal(robotsAllowsPath('User-agent: *\nDisallow: /private*', '/private/data'), false);
});

test('backs off transient HTTP failures and leaves permanent failures alone', async () => {
  const delays = [];
  let calls = 0;
  const response = await fetchWithBackoff(
    async () => ({ status: ++calls < 3 ? 503 : 200 }),
    async (ms) => delays.push(ms),
  );
  assert.equal(response.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [400, 800]);
  calls = 0;
  await fetchWithBackoff(
    async () => ({ status: ++calls && 403 }),
    async () => {},
  );
  assert.equal(calls, 1);
});
