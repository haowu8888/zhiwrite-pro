import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createTestApp } from './helpers/test-app.js';

test('SEO endpoints serve robots.txt, sitemap.xml, free tools, guides, and analytics', async () => {
  const context = createTestApp({
    config: { appOrigin: 'https://write.haowu.fun' }
  });

  const robotsRes = await request(context.app)
    .get('/robots.txt')
    .set('Host', 'write.haowu.fun')
    .expect(200);
  assert.match(robotsRes.text, /Sitemap: https:\/\/write\.haowu\.fun\/sitemap\.xml/);
  assert.match(robotsRes.text, /Allow: \/tools/);

  const sitemapRes = await request(context.app)
    .get('/sitemap.xml')
    .set('Host', 'write.haowu.fun')
    .expect(200);
  assert.match(sitemapRes.text, /https:\/\/write\.haowu\.fun\/tools\/text-check/);
  assert.match(sitemapRes.text, /https:\/\/write\.haowu\.fun\/tools\/citation/);
  assert.match(sitemapRes.text, /https:\/\/write\.haowu\.fun\/guides\/academic-rewrite/);

  const toolsRes = await request(context.app)
    .get('/tools')
    .set('Host', 'write.haowu.fun')
    .expect(200);
  assert.match(toolsRes.text, /免费中文写作与学术辅助工具箱/);

  const checkRes = await request(context.app)
    .get('/tools/text-check')
    .set('Host', 'write.haowu.fun')
    .expect(200);
  assert.match(checkRes.text, /free-tools\.js/);
  assert.match(checkRes.text, /application\/ld\+json/);

  const citationRes = await request(context.app)
    .get('/tools/citation')
    .set('Host', 'write.haowu.fun')
    .expect(200);
  assert.match(citationRes.text, /GB\/T 7714-2015/);

  const guideRes = await request(context.app)
    .get('/guides/academic-rewrite')
    .set('Host', 'write.haowu.fun')
    .expect(200);
  assert.match(guideRes.text, /论文学术降重与书面语改写指南/);

  await request(context.app)
    .get('/guides/nonexistent')
    .set('Host', 'write.haowu.fun')
    .expect(404);

  const trackRes = await request(context.app)
    .post('/api/analytics/event')
    .set('Host', 'write.haowu.fun')
    .set('Origin', 'https://write.haowu.fun')
    .send({ event: 'pageview', path: '/tools/text-check' })
    .expect(200);
  assert.equal(trackRes.body.counted, true);

  const adminAnalyticsRes = await request(context.app)
    .get('/api/admin/analytics')
    .set('Host', 'write.haowu.fun')
    .expect(200);
  assert.equal(adminAnalyticsRes.body.items[0].path, '/tools/text-check');
  assert.equal(adminAnalyticsRes.body.items[0].count, 1);

  context.db.close();
});
