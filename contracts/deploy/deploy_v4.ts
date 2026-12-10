import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";
import * as fs from "fs";
import * as path from "path";

/**
 * v4: BLOODLOCK: AFTER DARK, the story district, added next to the live game + economy (which stay as they are):
 *  - WorldRules / WorldSeal : the district's FHE work (external libraries, DELEGATECALL)
 *  - BloodlockWorld         : keys, sealed caches, the encrypted hunt, Crack the Lock, relics
 *  - BloodlockCrews         : crews, weekly points, encrypted crew treasuries
 *  - BloodlockAuction       : sealed-bid relic auctions in cBLOOD
 * World and Crews become cBLOOD minters. Run alone with `npx hardhat deploy --network sepolia --tags v4`.
 */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy, execute, read } = hre.deployments;
  const dir = path.resolve(__dirname, "../../web/src/chain");
  const file = path.join(dir, "deployment.json");
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const key = String(hre.network.config.chainId ?? hre.network.name);
  const cur = all[key] ?? {};
  const token = cur.token ?? (await hre.deployments.get("BloodToken")).address;
  const ladder = cur.ladder ?? (await hre.deployments.get("BloodlockLadder")).address;

  const wr = await deploy("WorldRules", { from: deployer, log: true });
  const ws = await deploy("WorldSeal", { from: deployer, log: true });
  const libraries = { WorldRules: wr.address, WorldSeal: ws.address };
  const world = await deploy("BloodlockWorld", { from: deployer, log: true, args: [token, ladder], libraries });
  const crews = await deploy("BloodlockCrews", { from: deployer, log: true, args: [token, world.address] });
  const auction = await deploy("BloodlockAuction", { from: deployer, log: true, args: [token, world.address] });

  const o = { from: deployer, log: true };
  if ((await read("BloodlockWorld", "crews")) === "0x0000000000000000000000000000000000000000")
    await execute("BloodlockWorld", o, "wire", crews.address, auction.address);
  // the live token may not be in this machine's hardhat-deploy records: call it directly
  const t = await hre.ethers.getContractAt("BloodToken", token, await hre.ethers.getSigner(deployer));
  for (const m of [world.address, crews.address]) if (!(await t.minter(m))) await (await t.setMinter(m, true)).wait();

  console.log(
    `WorldRules:       ${wr.address}\nWorldSeal:        ${ws.address}\nBloodlockWorld:   ${world.address}\nBloodlockCrews:   ${crews.address}\nBloodlockAuction: ${auction.address}`,
  );
  if (!fs.existsSync(dir)) return;
  all[key] = {
    ...cur,
    worldRules: wr.address,
    worldSeal: ws.address,
    world: world.address,
    crews: crews.address,
    auction: auction.address,
    worldBlock: world.receipt?.blockNumber ?? cur.worldBlock,
  };
  fs.writeFileSync(file, JSON.stringify(all, null, 2));
  for (const [name, d] of Object.entries({ BloodlockWorld: world, BloodlockCrews: crews, BloodlockAuction: auction }))
    fs.writeFileSync(path.join(dir, `${name}.abi.json`), JSON.stringify(d.abi, null, 1));
  console.log(`wrote ${file}`);
};
export default func;
func.id = "deploy_bloodlock_v4_world";
func.tags = ["v4"];
