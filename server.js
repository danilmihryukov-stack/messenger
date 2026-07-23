const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: { origin: "*", methods: ["GET", "POST"] },
  maxHttpBufferSize: 100e6
});

const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.static(path.join(__dirname)));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

const DATA_FILE = path.join(__dirname, 'data.json');

function loadData() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const data = fs.readFileSync(DATA_FILE, 'utf8');
      return JSON.parse(data);
    }
  } catch (error) {
    console.error('Ошибка загрузки данных:', error);
  }
  return { messages: [], users: [] };
}

function saveData(data) {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
  } catch (error) {
    console.error('Ошибка сохранения данных:', error);
  }
}

let appData = loadData();
const messages = appData.messages;
const registeredUsers = appData.users;

const onlineUsers = new Map();

io.on('connection', (socket) => {
  console.log('✅ Новый пользователь подключился:', socket.id);

  socket.on('join', (username) => {
    onlineUsers.set(socket.id, username);
    console.log(`👤 ${username} вошел в чат`);
    if (!registeredUsers.includes(username)) {
      registeredUsers.push(username);
      saveData({ messages, users: registeredUsers });
    }
    io.emit('online_users', Array.from(onlineUsers.values()));
  });

  socket.on('get_chat_history', (data) => {
    let filteredMessages = [];
    if (data.chatName === 'general') {
      filteredMessages = messages.filter(msg => !msg.isPrivate);
    } else {
      filteredMessages = messages.filter(msg => 
        msg.isPrivate && 
        ((msg.sender === data.currentUser && msg.receiver === data.chatName) ||
         (msg.sender === data.chatName && msg.receiver === data.currentUser))
      );
    }
    socket.emit('chat_history', filteredMessages);
  });

  socket.on('clear_chat', (data) => {
    if (data.chatName === 'general') {
      const privateMessages = messages.filter(msg => msg.isPrivate);
      messages.length = 0;
      messages.push(...privateMessages);
    } else {
      for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (msg.isPrivate && 
            ((msg.sender === data.currentUser && msg.receiver === data.chatName) ||
             (msg.sender === data.chatName && msg.receiver === data.currentUser))) {
          messages.splice(i, 1);
        }
      }
    }
    saveData({ messages, users: registeredUsers });
  });

  socket.on('send_voice_message', (data) => {
    const message = {
      id: Date.now(),
      sender: data.sender,
      type: 'voice',
      audioData: data.audioData,
      duration: data.duration,
      timestamp: new Date().toLocaleTimeString(),
      isPrivate: data.isPrivate || false,
      receiver: data.receiver
    };
    messages.push(message);
    saveData({ messages, users: registeredUsers });
    if (message.isPrivate) {
      for (const [sid, username] of onlineUsers.entries()) {
        if (username === data.receiver) {
          io.to(sid).emit('receive_message', message);
          break;
        }
      }
      socket.emit('receive_message', message);
    } else {
      io.emit('receive_message', message);
    }
  });

  socket.on('send_video_message', (data) => {
    const message = {
      id: Date.now(),
      sender: data.sender,
      type: 'video',
      videoData: data.videoData,
      duration: data.duration,
      timestamp: new Date().toLocaleTimeString(),
      isPrivate: data.isPrivate || false,
      receiver: data.receiver
    };
    messages.push(message);
    saveData({ messages, users: registeredUsers });
    if (message.isPrivate) {
      for (const [sid, username] of onlineUsers.entries()) {
        if (username === data.receiver) {
          io.to(sid).emit('receive_message', message);
          break;
        }
      }
      socket.emit('receive_message', message);
    } else {
      io.emit('receive_message', message);
    }
  });

  socket.on('send_private_message', (data) => {
    const message = {
      id: Date.now(),
      sender: data.sender,
      receiver: data.receiver,
      content: data.content,
      timestamp: new Date().toLocaleTimeString(),
      isPrivate: true
    };
    messages.push(message);
    saveData({ messages, users: registeredUsers });
    for (const [sid, username] of onlineUsers.entries()) {
      if (username === data.receiver) {
        io.to(sid).emit('receive_message', message);
        break;
      }
    }
    socket.emit('receive_message', message);
  });

  socket.on('send_message', (data) => {
    const message = {
      id: Date.now(),
      sender: data.sender,
      content: data.content,
      timestamp: new Date().toLocaleTimeString(),
      isPrivate: false
    };
    messages.push(message);
    saveData({ messages, users: registeredUsers });
    io.emit('receive_message', message);
  });

  // === ЗВОНКИ ===
  socket.on('call_user', (data) => {
    for (const [sid, username] of onlineUsers.entries()) {
      if (username === data.target) {
        io.to(sid).emit('incoming_call', { caller: data.caller });
        break;
      }
    }
  });

  socket.on('call_accepted', (data) => {
    for (const [sid, username] of onlineUsers.entries()) {
      if (username === data.caller) {
        io.to(sid).emit('call_accepted', { target: data.target });
        break;
      }
    }
  });

  socket.on('call_declined', (data) => {
    for (const [sid, username] of onlineUsers.entries()) {
      if (username === data.caller) {
        io.to(sid).emit('call_declined', { target: data.target });
        break;
      }
    }
  });

  socket.on('call_ended', (data) => {
    for (const [sid, username] of onlineUsers.entries()) {
      if (username === data.target) {
        io.to(sid).emit('call_ended', { caller: data.caller });
        break;
      }
    }
  });

  socket.on('call_offer', (data) => {
    for (const [sid, username] of onlineUsers.entries()) {
      if (username === data.to) {
        io.to(sid).emit('call_offer', { from: data.from, offer: data.offer });
        break;
      }
    }
  });

  socket.on('call_answer', (data) => {
    for (const [sid, username] of onlineUsers.entries()) {
      if (username === data.to) {
        io.to(sid).emit('call_answer', { from: data.from, answer: data.answer });
        break;
      }
    }
  });

  socket.on('ice_candidate', (data) => {
    for (const [sid, username] of onlineUsers.entries()) {
      if (username === data.to) {
        io.to(sid).emit('ice_candidate', { from: data.from, candidate: data.candidate });
        break;
      }
    }
  });

  socket.on('typing', (username) => {
    socket.broadcast.emit('user_typing', username);
  });

  socket.on('stop_typing', () => {});

  socket.on('disconnect', () => {
    const username = onlineUsers.get(socket.id);
    onlineUsers.delete(socket.id);
    console.log(`❌ ${username} вышел из чата`);
    io.emit('online_users', Array.from(onlineUsers.values()));
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Сервер запущен на http://0.0.0.0:${PORT}`);
});