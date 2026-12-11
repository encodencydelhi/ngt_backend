// Local dev only: router DNS (192.168.0.1) refuses SRV/TXT lookups Node needs
// for mongodb+srv:// Atlas hosts. Point Node's resolver at a public DNS.
require("dns").setServers(["8.8.8.8", "1.1.1.1"]);
