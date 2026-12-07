#!/data/data/com.termux/files/usr/bin/bash
# Installation de Card Scan dans Termux (à lancer une seule fois) :
#   bash ~/cardscan/scripts/install-termux.sh && source ~/.bashrc
pkg install -y python unzip git >/dev/null 2>&1 || true
DIR="$HOME/cardscan"

# --- Widget Termux:Widget : lance le serveur puis ouvre Chrome
mkdir -p "$HOME/.shortcuts/tasks"
rm -f "$HOME/.shortcuts/tasks/PSA-Scan"
cat > "$HOME/.shortcuts/tasks/Card-Scan" <<EOS
#!/data/data/com.termux/files/usr/bin/bash
pgrep -f "cardscan/server.py" >/dev/null || (cd "$DIR" && nohup python "$DIR/server.py" >/dev/null 2>&1 &)
sleep 1
termux-open-url http://localhost:8000
EOS
chmod +x "$HOME/.shortcuts/tasks/Card-Scan"

# --- Commandes "cardscan" et "cardscan-maj"
sed -i '/# >>> cardscan >>>/,/# <<< cardscan <<</d' "$HOME/.bashrc" 2>/dev/null || true
cat >> "$HOME/.bashrc" <<'EOS'
# >>> cardscan >>>
cardscan() {
  pkill -f "psa_scanner|cardscan/server.py" 2>/dev/null
  cd ~/cardscan && python ~/cardscan/server.py
}
cardscan-maj() {
  pkill -f "psa_scanner|cardscan/server.py" 2>/dev/null
  local z; z=$(ls -t ~/downloads/cardscan*.zip 2>/dev/null | head -1)
  if [ -n "$z" ]; then
    unzip -oq "$z" -d ~ && rm -f ~/downloads/cardscan*.zip && echo "✅ Mise à jour installée ($(cat ~/cardscan/VERSION 2>/dev/null))"
  elif [ -d ~/cardscan/.git ]; then
    (cd ~/cardscan && git pull)
  else
    echo "ℹ️  Aucune mise à jour trouvée : partage d'abord le zip à Termux."
  fi
  cardscan
}
# <<< cardscan <<<
EOS
echo "✅ Card Scan installé (version $(cat "$DIR/VERSION" 2>/dev/null))"
echo "Tape une fois :  source ~/.bashrc"
echo "Puis :  cardscan       → lancer l'app"
echo "        cardscan-maj   → installer le zip partagé puis lancer"
