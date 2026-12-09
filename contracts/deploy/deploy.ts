import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";
import * as fs from "fs";
import * as path from "path";

/**
 * Deploys the four BLOODLOCK contracts and hands the addresses/ABIs to the game client and the relayer:
 *  - BloodlockRules                    : every FHE computation (library, linked into Ladder + Versus)
 *  - BloodlockLadder / BloodlockVersus : the FHE game (Secret Commits, rounds)
 *  - BloodlockMoveLog                  : hash-chained brawl moves + player registry
 *  - BloodlockAccount                  : EIP-7702 delegate for gasless play
 */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;
  // the shared FHE rules library first: both game contracts DELEGATECALL into it (Sepolia code-size budget)
  const rules = await deploy("BloodlockRules", { from: deployer, log: true });
  const libraries = { BloodlockRules: rules.address };
  const ladder = await deploy("BloodlockLadder", { from: deployer, log: true, libraries });
  const versus = await deploy("BloodlockVersus", { from: deployer, log: true, libraries });
  const moveLog = await deploy("BloodlockMoveLog", { from: deployer, log: true });
  const account = await deploy("BloodlockAccount", { from: deployer, log: true });
  console.log(
    `BloodlockRules:   ${rules.address}\nBloodlockLadder:  ${ladder.address}\nBloodlockVersus:  ${versus.address}\nBloodlockMoveLog: ${moveLog.address}\nBloodlockAccount: ${account.address}`,
  );

  const dir = path.resolve(__dirname, "../../web/src/chain");
  if (!fs.existsSync(dir)) return;
  const file = path.join(dir, "deployment.json");
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  all[String(hre.network.config.chainId ?? hre.network.name)] = {
    network: hre.network.name,
    rules: rules.address,
    ladder: ladder.address,
    versus: versus.address,
    moveLog: moveLog.address,
    account: account.address,
  };
  fs.writeFileSync(file, JSON.stringify(all, null, 2));
  for (const [name, d] of Object.entries({ BloodlockLadder: ladder, BloodlockVersus: versus, BloodlockMoveLog: moveLog, BloodlockAccount: account }))
    fs.writeFileSync(path.join(dir, `${name}.abi.json`), JSON.stringify(d.abi, null, 1));
  console.log(`wrote ${file}`);
};
export default func;
func.id = "deploy_bloodlock_v2_1";
func.tags = ["Bloodlock"];
