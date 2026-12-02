const TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI2YjEwNmQ0MGM2MzU5YTVmMmQ4YzEwZjgiLCJyb2xlIjoiQURNSU4iLCJ0diI6MCwidHlwZSI6ImFjY2VzcyIsImlhdCI6MTc5NjIzODY2OSwiZXhwIjoxNzk2ODQzNDY5fQ.7tOIgd_iIqpl5G1LN7TFvvXsv2lhaAoInCjGMTNuFXE';
const BASE = 'http://localhost:5000';
(async () => {
  // Create a published blog
  const fd = new FormData();
  fd.append('title', 'Kilo Verification Blog');
  fd.append('slug', 'kilo-verification-blog');
  fd.append('excerpt', 'Verification excerpt for the blog fix.');
  fd.append('content', '<p>Verification content.</p>');
  fd.append('category', 'Technology');
  fd.append('status', 'published');
  fd.append('featured', 'false');
  fd.append('author', JSON.stringify({ name: 'Kilo Test', email: 'kilo@test.com' }));
  fd.append('tags', JSON.stringify(['test', 'verification']));
  fd.append('image', 'https://images.pexels.com/photos/270408/pexels-photo-270408.jpeg?auto=compress&cs=tinysrgb&w=800&h=400&dpr=1');
  fd.append('imageAlt', 'test image');
  fd.append('readTime', '1 min read');
  fd.append('sections', JSON.stringify([]));
  fd.append('seo', JSON.stringify({ metaTitle: '', metaDescription: '', keywords: [] }));

  const createRes = await fetch(`${BASE}/api/blogs`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` }, body: fd });
  const createData = await createRes.json();
  console.log('CREATE status:', createRes.status, 'success:', createData.success, 'blog status:', createData.data?.status, 'slug:', createData.data?.slug);

  // Fetch public list
  await new Promise(r => setTimeout(r, 500));
  const listRes = await fetch(`${BASE}/api/blogs?limit=6&status=published`);
  const listData = await listRes.json();
  console.log('PUBLIC totalBlogs:', listData.pagination?.totalBlogs);
  const found = listData.data.some(b => b.slug === 'kilo-verification-blog');
  console.log('Appears on public page:', found);
  listData.data.forEach(b => console.log('  ', b.status.padEnd(11), b.slug, '|', b.title));
})();
