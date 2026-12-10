import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";
import * as fs from "fs";
import * as path from "path";

/**
 * v3: the confidential economy, added next to the live game contracts (which stay as they are):
 *  - BloodToken      : cBLOOD, an ERC-7984 confidential token (OpenZeppelin confidential-contracts)
 *  - BloodlockVault  : Ranked rewards (encrypted random bonus) + sealed Versus wagers; the token's only minter
 *  - BloodlockLobby  : fighter names, presence, on-chain challenges
 * Run alone with `npx hardhat deploy --network sepolia --tags v3`.
 */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy, execute, read } = hre.deployments;
  const dir = path.resolve(__dirname, "../../web/src/chain");
  const file = path.join(dir, "deployment.json");
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const key = String(hre.network.config.chainId ?? hre.network.name);
  const cur = all[key] ?? {};
  const ladder = cur.ladder ?? (await hre.deployments.get("BloodlockLadder")).address;
  const versus = cur.versus ?? (await hre.deployments.get("BloodlockVersus")).address;

  const token = await deploy("BloodToken", { from: deployer, log: true });
  const vault = await deploy("BloodlockVault", { from: deployer, log: true, args: [token.address, ladder, versus] });
  const lobby = await deploy("BloodlockLobby", { from: deployer, log: true });
  if (!(await read("BloodToken", "minter", vault.address))) await execute("BloodToken", { from: deployer, log: true }, "setMinter", vault.address, true);
  console.log(`BloodToken:     ${token.address}\nBloodlockVault: ${vault.address}\nBloodlockLobby: ${lobby.address}`);

  if (!fs.existsSync(dir)) return;
  all[key] = { ...cur, token: token.address, vault: vault.address, lobby: lobby.address, lobbyBlock: lobby.receipt?.blockNumber ?? cur.lobbyBlock };
  fs.writeFileSync(file, JSON.stringify(all, null, 2));
  for (const [name, d] of Object.entries({ BloodToken: token, BloodlockVault: vault, BloodlockLobby: lobby }))
    fs.writeFileSync(path.join(dir, `${name}.abi.json`), JSON.stringify(d.abi, null, 1));
  console.log(`wrote ${file}`);
};
export default func;
func.id = "deploy_bloodlock_v3_economy";
func.tags = ["v3"];
