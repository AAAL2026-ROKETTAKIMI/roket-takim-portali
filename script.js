
const DB = {
  users: "roket_users",
  posts: "roket_posts",
  session: "roket_session"
};

const $ = id => document.getElementById(id);

function read(key, fallback = []) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

let currentUser = null;
let selectedImage = "";

// Kullanıcı adı kontrolü
function cleanUsername(value) {
  return value.trim().toLowerCase();
}

// Şifreyi özetle
async function hashPassword(password, salt) {
  const data = new TextEncoder().encode(salt + password);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

// Güvenli oturum ekranı
function showAuth() {
  $("authScreen").hidden = false;
  $("appScreen").hidden = true;
}

function showApp() {
  $("authScreen").hidden = true;
  $("appScreen").hidden = false;

  $("sideName").textContent = currentUser.name;
  $("welcomeName").textContent = "Merhaba, " + currentUser.name;
  $("sideAvatar").textContent = currentUser.name[0].toUpperCase();
  $("topAvatar").textContent = currentUser.name[0].toUpperCase();

  $("workDate").value = new Date().toLocaleDateString("en-CA");
  render();
}

// GİRİŞ VE KAYIT SEKMELE Rİ
$("loginTab").onclick = () => {
  $("loginTab").classList.add("active");
  $("registerTab").classList.remove("active");
  $("loginForm").hidden = false;
  $("registerForm").hidden = true;
  $("authMessage").textContent = "";
};

$("registerTab").onclick = () => {
  $("registerTab").classList.add("active");
  $("loginTab").classList.remove("active");
  $("registerForm").hidden = false;
  $("loginForm").hidden = true;
  $("authMessage").textContent = "";
};

// KAYIT
$("registerForm").addEventListener("submit", async e => {
  e.preventDefault();

  const name = $("registerName").value.trim();
  const username = cleanUsername($("registerUsername").value);
  const password = $("registerPassword").value;

  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    $("authMessage").textContent =
      "Kullanıcı adı 3-20 karakter olmalı; harf, rakam ve _ kullan.";
    return;
  }

  if (password.length < 6) {
    $("authMessage").textContent = "Şifre en az 6 karakter olmalı.";
    return;
  }

  const users = read(DB.users);

  if (users.some(u => u.username === username)) {
    $("authMessage").textContent = "Bu kullanıcı adı zaten kullanılıyor.";
    return;
  }

  const salt = crypto.randomUUID();
  const passwordHash = await hashPassword(password, salt);

  users.push({
    id: crypto.randomUUID(),
    name,
    username,
    salt,
    passwordHash
  });

  save(DB.users, users);

  $("authMessage").style.color = "#27835b";
  $("authMessage").textContent = "Hesabın oluşturuldu! Şimdi giriş yapabilirsin.";

  $("registerForm").reset();
});

// GİRİŞ
$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();

  const username = cleanUsername($("loginUsername").value);
  const password = $("loginPassword").value;

  const users = read(DB.users);
  const user = users.find(u => u.username === username);

  if (!user) {
    $("authMessage").textContent = "Kullanıcı adı veya şifre hatalı.";
    return;
  }

  const hash = await hashPassword(password, user.salt);

  if (hash !== user.passwordHash) {
    $("authMessage").textContent = "Kullanıcı adı veya şifre hatalı.";
    return;
  }

  currentUser = user;
  sessionStorage.setItem(DB.session, user.id);

  $("authMessage").textContent = "";
  $("loginForm").reset();
  showApp();
});

// OTURUM KONTROLÜ
function restoreSession() {
  const id = sessionStorage.getItem(DB.session);

  if (!id) {
    showAuth();
    return;
  }

  const user = read(DB.users).find(u => u.id === id);

  if (!user) {
    sessionStorage.removeItem(DB.session);
    showAuth();
    return;
  }

  currentUser = user;
  showApp();
}

// ÇIKIŞ
$("logoutBtn").onclick = () => {
  sessionStorage.removeItem(DB.session);
  currentUser = null;
  showAuth();
};

// SAYFA GEÇİŞLERİ
function navigate(page) {
  const pages = ["home", "journal", "posts", "calendar", "admin"];
  if (!pages.includes(page)) return;

  pages.forEach(p => {
    $(p + "Page").hidden = p !== page;
  });

  document.querySelectorAll(".side-link").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.page === page);
  });

  const titles = {
    home: "Genel Bakış",
    journal: "Çalışma Günlüğü",
    posts: "Takım Paylaşımları"
  };

  $("pageTitle").textContent = titles[page];

  if (page === "posts") renderPosts($("allPosts"), true);
}

document.querySelectorAll("[data-page]").forEach(btn => {
  btn.onclick = () => navigate(btn.dataset.page);
});

document.querySelectorAll("[data-go]").forEach(btn => {
  btn.onclick = () => navigate(btn.dataset.go);
});

// FOTOĞRAF ÖNİZLEMESİ
$("workImage").addEventListener("change", e => {
  const file = e.target.files[0];
  selectedImage = "";

  if (!file) {
    $("imagePreview").hidden = true;
    return;
  }

  if (!file.type.startsWith("image/")) {
    alert("Lütfen bir resim dosyası seç.");
    e.target.value = "";
    return;
  }

  if (file.size > 1024 * 1024) {
    alert("Fotoğraf en fazla 1 MB olabilir.");
    e.target.value = "";
    return;
  }

  const reader = new FileReader();

  reader.onload = () => {
    selectedImage = reader.result;
    $("imagePreview").src = selectedImage;
    $("imagePreview").hidden = false;
  };

  reader.readAsDataURL(file);
});

// YENİ ÇALIŞMA
$("postForm").addEventListener("submit", e => {
  e.preventDefault();

  if (!currentUser) return;

  const date = $("workDate").value;
  const title = $("workTitle").value.trim();
  const description = $("workDescription").value.trim();

  if (!date || !title || !description) return;

  if (date > new Date().toLocaleDateString("en-CA")) {
    $("postMessage").textContent = "Gelecek bir tarih için çalışma kaydedemezsin.";
    return;
  }

  const posts = read(DB.posts);

  posts.unshift({
    id: crypto.randomUUID(),
    userId: currentUser.id,
    author: currentUser.name,
    date,
    title,
    description,
    image: selectedImage,
    createdAt: new Date().toISOString()
  });

  try {
    save(DB.posts, posts);
  } catch {
    $("postMessage").textContent =
      "Kayıt alanı doldu. Fotoğrafı küçültüp tekrar dene.";
    return;
  }

  $("postForm").reset();
  $("workDate").value = new Date().toLocaleDateString("en-CA");
  $("imagePreview").hidden = true;
  selectedImage = "";

  $("postMessage").textContent = "Çalışman başarıyla yayınlandı!";
  $("postMessage").style.color = "#27835b";

  render();
});

// TARİH GÖSTERİMİ
function formatDate(date) {
  return new Date(date + "T12:00:00").toLocaleDateString("tr-TR", {
    day: "numeric",
    month: "long",
    year: "numeric"
  });
}

// GÜVENLİ HTML METNİ
function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

// PAYLAŞIM KARTI
function createPostCard(post) {
  const card = document.createElement("article");
  card.className = "post-card";

  if (post.image) {
    const img = document.createElement("img");
    img.className = "post-image";
    img.src = post.image;
    img.alt = "Çalışma fotoğrafı";
    card.appendChild(img);
  }

  const body = document.createElement("div");
  body.className = "post-body";

  const date = document.createElement("span");
  date.className = "post-date";
  date.textContent = formatDate(post.date);

  const title = document.createElement("h3");
  title.textContent = post.title;

  const description = document.createElement("p");
  description.textContent = post.description;

  const footer = document.createElement("div");
  footer.className = "post-footer";

  const author = document.createElement("span");
  author.textContent = "👤 " + post.author;

  footer.appendChild(author);

  if (currentUser && currentUser.id === post.userId) {
    const del = document.createElement("button");
    del.className = "delete-btn";
    del.textContent = "Sil";
    del.onclick = () => deletePost(post.id);
    footer.appendChild(del);
  }

  body.append(date, title, description, footer);
  card.appendChild(body);

  return card;
}

// PAYLAŞIMLARI GÖSTER
function renderPosts(container, filters = false) {
  let posts = read(DB.posts);

  if (filters) {
    const search = $("searchInput").value.trim().toLocaleLowerCase("tr");
    const date = $("filterDate").value;

    posts = posts.filter(post => {
      const matchesSearch =
        post.title.toLocaleLowerCase("tr").includes(search) ||
        post.author.toLocaleLowerCase("tr").includes(search);

      const matchesDate = !date || post.date === date;

      return matchesSearch && matchesDate;
    });
  }

  container.replaceChildren();

  posts.forEach(post => container.appendChild(createPostCard(post)));

  if (container.id === "allPosts") {
    $("emptyMessage").hidden = posts.length !== 0;
  }
}

// SİLME
function deletePost(id) {
  const posts = read(DB.posts);
  const post = posts.find(p => p.id === id);

  if (!post || post.userId !== currentUser.id) return;

  if (!confirm("Bu çalışmayı silmek istiyor musun?")) return;

  save(DB.posts, posts.filter(p => p.id !== id));
  render();
}

// İSTATİSTİKLER
function render() {
  const posts = read(DB.posts);
  const users = read(DB.users);
  const days = new Set(posts.map(p => p.date));

  $("totalPosts").textContent = posts.length;
  $("totalDays").textContent = days.size;
  $("totalMembers").textContent = users.length;

  renderPosts($("homePosts"));
  renderPosts($("allPosts"), true);
}

// ARAMA VE FİLTRE
$("searchInput").addEventListener("input", () => {
  renderPosts($("allPosts"), true);
});

$("filterDate").addEventListener("change", () => {
  renderPosts($("allPosts"), true);
});

// BAŞLAT
restoreSession();


const attendanceKey = "roket_attendance";

let calendarDate = new Date();
let selectedDate = "";

function getAttendance() {
  try {
    return JSON.parse(localStorage.getItem(attendanceKey)) || [];
  } catch {
    return [];
  }
}

function saveAttendance(data) {
  localStorage.setItem(attendanceKey, JSON.stringify(data));
}

function dateKey(year, month, day) {
  return [
    year,
    String(month + 1).padStart(2, "0"),
    String(day).padStart(2, "0")
  ].join("-");
}

// Günlük katılım
$("attendanceBtn").onclick = () => {
  if (!currentUser) return;

  const task = $("taskSelect").value;
  const description = $("taskDescription").value.trim();

  if (!task || !description) {
    $("attendanceMessage").textContent =
      "Lütfen görevini ve açıklamanı yaz.";
    return;
  }

  const date = new Date().toLocaleDateString("en-CA");
  const records = getAttendance();

  const existing = records.find(
    r => r.userId === currentUser.id && r.date === date
  );

  if (existing) {
    existing.task = task;
    existing.description = description;
  } else {
    records.push({
      id: crypto.randomUUID(),
      userId: currentUser.id,
      name: currentUser.name,
      date,
      task,
      description
    });
  }

  saveAttendance(records);
  $("attendanceMessage").textContent =
    "Bugünkü katılımın kaydedildi!";
  $("attendanceMessage").style.color = "#27835b";

  renderCalendar();
  renderAdmin();
};

// Takvim
function renderCalendar() {
  const year = calendarDate.getFullYear();
  const month = calendarDate.getMonth();

  $("monthTitle").textContent =
    calendarDate.toLocaleDateString("tr-TR", {
      month: "long",
      year: "numeric"
    });

  const grid = $("calendarGrid");
  grid.replaceChildren();

  ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"]
    .forEach(day => {
      const el = document.createElement("div");
      el.textContent = day;
      el.style.textAlign = "center";
      el.style.fontSize = "12px";
      el.style.padding = "8px 0";
      el.style.color = "#8290a0";
      grid.appendChild(el);
    });

  const firstDay = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const records = getAttendance();

  const today = new Date().toLocaleDateString("en-CA");

  for (let i = 0; i < firstDay; i++) {
    const empty = document.createElement("div");
    grid.appendChild(empty);
  }

  for (let day = 1; day <= days; day++) {
    const key = dateKey(year, month, day);
    const count = records.filter(r => r.date === key).length;

    const btn = document.createElement("button");
    btn.className = "calendar-day";

    if (count) btn.classList.add("has-attendance");
    if (key === today) btn.classList.add("today");
    if (key === selectedDate) btn.classList.add("selected");

    const number = document.createElement("span");
    number.textContent = day;

    const info = document.createElement("small");
    info.textContent = count ? count + " üye" : "";

    btn.append(number, info);
    btn.onclick = () => {
      selectedDate = key;
      renderCalendar();
      showAttendance(key);
    };

    grid.appendChild(btn);
  }
}

// Seçilen günün üyeleri
function showAttendance(date) {
  $("selectedDateTitle").textContent = formatDate(date);

  const list = $("attendanceList");
  list.replaceChildren();

  const records = getAttendance().filter(r => r.date === date);

  if (!records.length) {
    list.textContent = "Bu gün için katılım kaydı bulunmuyor.";
    return;
  }

  records.forEach(record => {
    const row = document.createElement("div");
    row.className = "attendance-item";

    const name = document.createElement("strong");
    name.textContent = record.name;

    const task = document.createElement("small");
    task.textContent = record.task + " · " + record.description;

    row.append(name, task);
    list.appendChild(row);
  });
}

$("prevMonth").onclick = () => {
  calendarDate.setMonth(calendarDate.getMonth() - 1);
  renderCalendar();
};

$("nextMonth").onclick = () => {
  calendarDate.setMonth(calendarDate.getMonth() + 1);
  renderCalendar();
};

// Yönetici kontrolü
function isAdmin() {
  return currentUser && currentUser.username === "admin";
}

function renderAdmin() {
  if (!isAdmin()) return;

  const users = read(DB.users);
  const records = getAttendance();
  const posts = read(DB.posts);

  $("adminMembers").textContent = users.length;
  $("adminAttendance").textContent = records.length;
  $("adminPosts").textContent = posts.length;

  const memberList = $("memberList");
  memberList.replaceChildren();

  users.forEach(user => {
    const row = document.createElement("div");
    row.className = "member-row";

    const name = document.createElement("span");
    name.textContent = user.name + " (@" + user.username + ")";

    row.appendChild(name);

    if (user.username !== "admin") {
      const button = document.createElement("button");
      button.className = "admin-delete";
      button.textContent = "Üyeyi sil";

      button.onclick = () => {
        if (!confirm(user.name + " hesabı silinsin mi?")) return;

        save(DB.users, read(DB.users).filter(u => u.id !== user.id));
        save(DB.posts, read(DB.posts).filter(p => p.userId !== user.id));
        saveAttendance(getAttendance().filter(r => r.userId !== user.id));

        renderAdmin();
        render();
      };

      row.appendChild(button);
    }

    memberList.appendChild(row);
  });

  const attendanceList = $("adminAttendanceList");
  attendanceList.replaceChildren();

  records.slice().reverse().slice(0, 30).forEach(record => {
    const row = document.createElement("div");
    row.className = "attendance-item";

    const name = document.createElement("strong");
    name.textContent = record.name + " · " + formatDate(record.date);

    const task = document.createElement("small");
    task.textContent = record.task + " — " + record.description;

    row.append(name, task);
    attendanceList.appendChild(row);
  });
}

// Sayfa geçişlerini güncelle
const oldNavigate = navigate;

navigate = function(page) {
  if (page === "admin" && !isAdmin()) return;

  if (page === "calendar") {
    renderCalendar();
  }

  if (page === "admin") {
    renderAdmin();
  }

  oldNavigate(page);
};

// Yönetici menüsü
function updateRole() {
  $("adminMenu").hidden = !isAdmin();
}

// Önceki showApp fonksiyonunun sonuna ekle:
// updateRole();
