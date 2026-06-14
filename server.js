require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

app.use((req, res, next) => {
  console.log('Incoming request:', req.method, req.path);
  next();
});

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

// GET all products (with optional category filter)
app.get('/api/products', async (req, res) => {
  let query = supabase.from('products').select('*');
  if (req.query.category) query = query.eq('category', req.query.category);
  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET single product
app.get('/api/products/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { data, error } = await supabase.from('products').select('*').eq('id', id).single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET all categories
app.get('/api/categories', async (req, res) => {
  const { data, error } = await supabase.from('products').select('category');
  if (error) return res.status(500).json({ error: error.message });
  const categories = [...new Set(data.map(p => p.category).filter(Boolean))];
  res.json(categories);
});

// POST add product
app.post('/api/products', async (req, res) => {
  const { name, price, image_url, category, stock, description } = req.body;
  const { data, error } = await supabase.from('products').insert([{ name, price, image_url, category, stock: stock || 0, description }]).select();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data[0]);
});

// PUT update product
app.put('/api/products/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { name, price, category, stock, image_url, sale_price, sale_ends_at, description } = req.body;
  const updates = { name, price, category, stock, description };
  if (image_url !== undefined) updates.image_url = image_url;
  if (sale_price !== undefined) updates.sale_price = sale_price || null;
  if (sale_ends_at !== undefined) updates.sale_ends_at = sale_ends_at || null;
  const { data, error } = await supabase.from('products').update(updates).eq('id', id).select();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data[0]);
});

// PUT update product stock
app.put('/api/products/:id/stock', async (req, res) => {
  const id = Number(req.params.id);
  const { stock } = req.body;
  const { data, error } = await supabase.from('products').update({ stock }).eq('id', id).select();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data[0]);
});

// DELETE product
app.delete('/api/products/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { error } = await supabase.from('products').delete().eq('id', id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ success: true });
});

// GET search products
app.get('/api/search', async (req, res) => {
  const query = req.query.q;
  if (!query) return res.json([]);
  const { data, error } = await supabase.from('products').select('*').ilike('name', `%${query}%`);
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET cart
app.get('/api/cart', async (req, res) => {
  const user_id = req.query.user_id;
  if (!user_id) return res.json([]);
  const { data, error } = await supabase.from('cart').select('*').eq('user_id', user_id);
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST add to cart
app.post('/api/cart', async (req, res) => {
  const { id, user_id } = req.body;
  if (!user_id) return res.status(401).json({ error: 'Not logged in' });

  const { data: product, error: findError } = await supabase
    .from('products').select('*').eq('id', id).single();
  if (findError) return res.status(404).json({ error: 'Product not found' });

  if (product.stock !== null && product.stock <= 0) {
    return res.status(400).json({ error: 'Out of stock' });
  }

  const { data: existing } = await supabase
    .from('cart').select('*').eq('product_id', id).eq('user_id', user_id).single();

  if (existing) {
    if (product.stock !== null && existing.quantity >= product.stock) {
      return res.status(400).json({ error: 'Not enough stock' });
    }
    const { data, error } = await supabase
      .from('cart').update({ quantity: existing.quantity + 1 })
      .eq('product_id', id).eq('user_id', user_id).select();
    if (error) return res.status(500).json({ error: error.message });
    res.json(data[0]);
  } else {
    const { data, error } = await supabase
      .from('cart').insert([{ product_id: product.id, name: product.name, price: product.price, quantity: 1, user_id }]).select();
    if (error) return res.status(500).json({ error: error.message });
    res.json(data[0]);
  }
});

// DELETE remove from cart
app.delete('/api/cart/:id', async (req, res) => {
  const id = Number(req.params.id);
  const user_id = req.query.user_id;

  const { data: existing } = await supabase
    .from('cart').select('*').eq('id', id).eq('user_id', user_id).single();

  if (existing && existing.quantity > 1) {
    const { error } = await supabase
      .from('cart').update({ quantity: existing.quantity - 1 }).eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
  } else {
    const { error } = await supabase.from('cart').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
  }
  res.json({ success: true });
});

// POST checkout
app.post('/api/checkout', async (req, res) => {
  const { user_id, items, total, full_name, email, phone, address, city, postal_code, country } = req.body;

  for (const item of items) {
    const { data: product } = await supabase.from('products').select('stock').eq('id', item.product_id).single();
    if (product && product.stock !== null) {
      const newStock = Math.max(0, product.stock - item.quantity);
      await supabase.from('products').update({ stock: newStock }).eq('id', item.product_id);
    }
  }

  const { data, error } = await supabase.from('orders').insert([{
    user_id, items, total, full_name, email, phone, address, city, postal_code, country
  }]).select();
  if (error) return res.status(500).json({ error: error.message });

  await supabase.from('cart').delete().eq('user_id', user_id);
  res.json(data[0]);
});

// GET orders for a user
app.get('/api/orders', async (req, res) => {
  const user_id = req.query.user_id;
  if (!user_id) return res.json([]);
  const { data, error } = await supabase.from('orders').select('*').eq('user_id', user_id).order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET all orders (admin)
app.get('/api/orders/all', async (req, res) => {
  const { data, error } = await supabase.from('orders').select('*').order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET banners
app.get('/api/banners', async (req, res) => {
  const { data, error } = await supabase.from('banners').select('*').eq('active', true).order('position');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST add banner
app.post('/api/banners', async (req, res) => {
  const { title, subtitle, button_text, link, image_url, position, active } = req.body;
  const { data, error } = await supabase.from('banners').insert([{ title, subtitle, button_text, link, image_url, position, active }]).select();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data[0]);
});

// PUT update banner
app.put('/api/banners/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { title, subtitle, button_text, link, image_url, position, active } = req.body;
  const { data, error } = await supabase.from('banners').update({ title, subtitle, button_text, link, image_url, position, active }).eq('id', id).select();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data[0]);
});

// DELETE banner
app.delete('/api/banners/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { error } = await supabase.from('banners').delete().eq('id', id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ success: true });
});

// GET hero
app.get('/api/hero', async (req, res) => {
  const { data, error } = await supabase.from('hero').select('*').limit(1).single();
  if (error && error.code !== 'PGRST116') return res.status(500).json({ error: error.message });
  res.json(data || {});
});

// POST/PUT hero (upsert)
app.post('/api/hero', async (req, res) => {
  const { id, title, subtitle, image_url } = req.body;
  let result;
  if (id) {
    result = await supabase.from('hero').update({ title, subtitle, image_url }).eq('id', id).select();
  } else {
    result = await supabase.from('hero').insert([{ title, subtitle, image_url }]).select();
  }
  if (result.error) return res.status(500).json({ error: result.error.message });
  res.json(result.data[0]);
});

app.listen(3001, () => {
  console.log('Server running on http://localhost:3001');
});