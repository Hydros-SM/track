'use strict';

// Проект Supabase «TazaQala».
// Publishable-ключ открытый: он только обращается к проекту, а доступ к данным
// ограничивают политики из supabase/schema.sql. Секретный (service_role / sb_secret)
// ключ сюда вставлять нельзя.
// Чтобы запустить локальное демо без облака, замените оба значения на пустые строки.
const SUPABASE_URL = 'https://yupswzodrfjnhaijsbfi.supabase.co';
const SUPABASE_KEY = 'sb_publishable_jIDBRz0UWUIGlCFGwWgoQA_rrqR_Fis';

// Не трогайте строки ниже
const sbEnabled = Boolean(SUPABASE_URL && SUPABASE_KEY);
const sb = sbEnabled ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;
